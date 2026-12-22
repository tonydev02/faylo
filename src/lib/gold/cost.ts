import { gramsToMilligrams, parseGramsToMilligrams, type GoldEntry } from "./ledger.ts";

// Pure gold cost rule (#111). Cost is the total paid on the starting holding and the buys, and each sell removes
// grams sold times the average cost per gram at that point. Entries are processed in date order; on one date the order
// is starting, then buys, then sells, and sells on one date keep the order they were recorded in (createdAt, then id).
// Price updates never change the cost. Money is whole yen and grams are whole milligrams, so all arithmetic is exact
// bigint math. The database (gold_account_costs) implements the same rule with numeric integer math; the shared sample
// in tests/gold-cost.test.mjs and the pgTAP sample hold the two together.

export type GoldUnknownEntry = {
  id: string;
  kind: "starting" | "buy";
  occurredOn: string;
};

export type GoldCostState = {
  // Remaining cost in whole yen, or null when a starting holding or buy on or before the date has no total paid.
  cost: bigint | null;
  // Grams held on the date, in milligrams.
  heldMilligrams: bigint;
  // The earliest starting holding or buy without a total paid, in processing order; null when the cost is known.
  unknownEntry: GoldUnknownEntry | null;
};

export type GoldSellPreview =
  | { kind: "cost"; reduction: bigint; averagePerGram: bigint }
  | { kind: "unknown"; entry: GoldUnknownEntry }
  | { kind: "none" };

const KIND_ORDER: Record<GoldEntry["kind"], number> = { starting: 0, buy: 1, sell: 2, price: 3 };

// Non-negative numerator over a positive denominator, rounded to the nearest integer with halves rounded up. For
// non-negative values that is half away from zero. Exact: no division of floats.
export function roundHalfUpDivide(numerator: bigint, denominator: bigint): bigint {
  if (denominator <= BigInt(0) || numerator < BigInt(0)) throw new RangeError("Rounded division needs a positive denominator.");
  return (BigInt(2) * numerator + denominator) / (BigInt(2) * denominator);
}

// Cost removed by a sale: cost before the sale times grams sold over grams held before it, rounded to whole yen.
export function sellReduction(costYen: bigint, heldMilligrams: bigint, soldMilligrams: bigint): bigint {
  if (heldMilligrams <= BigInt(0) || soldMilligrams < BigInt(0) || soldMilligrams > heldMilligrams || costYen < BigInt(0)) {
    throw new RangeError("A sale needs grams held at least as large as the grams sold, and a non-negative cost.");
  }
  return roundHalfUpDivide(costYen * soldMilligrams, heldMilligrams);
}

function compareProcessingOrder(left: GoldEntry, right: GoldEntry): number {
  if (left.occurredOn !== right.occurredOn) return left.occurredOn < right.occurredOn ? -1 : 1;
  if (KIND_ORDER[left.kind] !== KIND_ORDER[right.kind]) return KIND_ORDER[left.kind] - KIND_ORDER[right.kind];
  const created = Date.parse(left.createdAt) - Date.parse(right.createdAt);
  if (created !== 0) return created;
  if (left.id === right.id) return 0;
  return left.id < right.id ? -1 : 1;
}

// The cost, held grams and unknown entry of a gold account on a local date. Entries dated after it are ignored.
export function goldCostOn(entries: readonly GoldEntry[], localDate: string): GoldCostState {
  const ordered = entries
    .filter((entry) => entry.kind !== "price" && entry.occurredOn <= localDate)
    .sort(compareProcessingOrder);
  let cost = BigInt(0);
  let held = BigInt(0);
  let unknownEntry: GoldUnknownEntry | null = null;
  for (const entry of ordered) {
    if (entry.grams === null) throw new RangeError("A gold entry with grams is needed for the cost.");
    const milligrams = gramsToMilligrams(entry.grams);
    if (entry.kind === "sell") {
      // Once the cost is unknown it stays unknown, so no reduction is worked out; the grams still leave the holding.
      if (unknownEntry === null) cost -= sellReduction(cost, held, milligrams);
      held -= milligrams;
      continue;
    }
    held += milligrams;
    if (entry.totalPaid === null) {
      unknownEntry ??= { id: entry.id, kind: entry.kind as "starting" | "buy", occurredOn: entry.occurredOn };
    } else if (unknownEntry === null) {
      cost += BigInt(entry.totalPaid);
    }
  }
  return { cost: unknownEntry === null ? cost : null, heldMilligrams: held, unknownEntry };
}

// The read-only line of the Sell form (#111): what a sale on the given date would remove from the cost, with the average
// per gram before it. It uses only the entries on or before that date, so it matches the cost the sale will get once saved
// (a sale recorded later sits after the sales already on that date). Nothing is shown for empty or invalid grams, for more
// grams than are held on that date, or when the cost is unknown (the unknown entry is named instead).
export function goldSellPreview(entries: readonly GoldEntry[], sale: { occurredOn: string; grams: string }): GoldSellPreview {
  try {
    return sellPreview(entries, sale);
  } catch (error) {
    // The form renders this during the client render: a broken invariant in the stored entries shows no cost line rather
    // than failing the whole inspector. The pure helpers above still throw, so their tests keep the rule.
    if (error instanceof RangeError) return { kind: "none" };
    throw error;
  }
}

function sellPreview(entries: readonly GoldEntry[], sale: { occurredOn: string; grams: string }): GoldSellPreview {
  const milligrams = parseGramsToMilligrams(sale.grams);
  if (milligrams === null || milligrams === BigInt(0)) return { kind: "none" };
  const before = goldCostOn(entries, sale.occurredOn);
  if (before.unknownEntry !== null) return { kind: "unknown", entry: before.unknownEntry };
  if (before.cost === null || milligrams > before.heldMilligrams) return { kind: "none" };
  return {
    kind: "cost",
    reduction: sellReduction(before.cost, before.heldMilligrams, milligrams),
    averagePerGram: roundHalfUpDivide(before.cost * BigInt(1000), before.heldMilligrams),
  };
}
