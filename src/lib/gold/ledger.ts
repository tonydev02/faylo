import { isValuationStale } from "../investments/valuation-state.ts";

// Pure gold holding rules (#110). Grams are exact: they are held as whole milligrams (three decimal places), never as
// binary floating point. Money is whole yen. The database repeats the oversell rule and the value formula; this module
// serves the UI (the grams held, the latest price and its date, the oversell pre-check) and the unit tests.

export type GoldEntryKind = "starting" | "buy" | "sell" | "price";

export type GoldEntry = {
  id: string;
  kind: GoldEntryKind;
  occurredOn: string;
  grams: string | null;
  pricePerGram: string | null;
  totalPaid: string | null;
  updatedAt: string;
  // Recording time; orders sells recorded on the same date (cost.ts).
  createdAt: string;
};

const GRAM_SCALE = BigInt(1000);
const GRAMS_PATTERN = /^([0-9]+)(?:\.([0-9]{1,3}))?$/;

// Grams as text ("1.5", "60") to whole milligrams, or null when the text is not a decimal with at most three places.
export function parseGramsToMilligrams(grams: string): bigint | null {
  const match = GRAMS_PATTERN.exec(grams);
  if (!match) return null;
  const [, whole, fraction = ""] = match;
  return BigInt(whole) * GRAM_SCALE + BigInt(fraction.padEnd(3, "0"));
}

// Same as parseGramsToMilligrams for text the caller has already validated. Throws on anything else.
export function gramsToMilligrams(grams: string): bigint {
  const milligrams = parseGramsToMilligrams(grams);
  if (milligrams === null) throw new RangeError("Grams must be a decimal with at most three places.");
  return milligrams;
}

// Whole milligrams back to grams text, without trailing zeros ("60", "1.5", "0.125").
export function milligramsToGrams(milligrams: bigint): string {
  const negative = milligrams < BigInt(0);
  const absolute = negative ? -milligrams : milligrams;
  const whole = absolute / GRAM_SCALE;
  const fraction = (absolute % GRAM_SCALE).toString().padStart(3, "0").replace(/0+$/, "");
  return `${negative ? "-" : ""}${whole}${fraction ? `.${fraction}` : ""}`;
}

// Grams text as displayed: no trailing zeros, so "20.000" shows as "20".
export function formatGrams(grams: string): string {
  const milligrams = parseGramsToMilligrams(grams);
  return milligrams === null ? grams : milligramsToGrams(milligrams);
}

// Signed effect of one entry on the grams held, in milligrams. Prices and entries without grams have no effect.
function gramEffect(entry: GoldEntry): bigint {
  if (entry.grams === null || entry.kind === "price") return BigInt(0);
  const milligrams = gramsToMilligrams(entry.grams);
  return entry.kind === "sell" ? -milligrams : milligrams;
}

// Grams held on a local date: starting holding plus buys minus sells dated on or before it, in milligrams.
export function gramsHeldOn(entries: readonly GoldEntry[], localDate: string): bigint {
  return entries
    .filter((entry) => entry.occurredOn <= localDate)
    .reduce((total, entry) => total + gramEffect(entry), BigInt(0));
}

// The latest price update on or before a local date, or null when there is none yet.
export function latestPriceOn(entries: readonly GoldEntry[], localDate: string): GoldEntry | null {
  let latest: GoldEntry | null = null;
  for (const entry of entries) {
    if (entry.kind !== "price" || entry.occurredOn > localDate) continue;
    if (latest === null || entry.occurredOn > latest.occurredOn) latest = entry;
  }
  return latest;
}

// The latest price update of the account, whatever its date. Buys and sells never count: only price updates do.
export function latestPriceUpdate(entries: readonly GoldEntry[]): GoldEntry | null {
  let latest: GoldEntry | null = null;
  for (const entry of entries) {
    if (entry.kind !== "price") continue;
    if (latest === null || entry.occurredOn > latest.occurredOn) latest = entry;
  }
  return latest;
}

// Stale means the latest price update is more than 30 days old (the same rule as investment valuations). An account with
// no price update has no value, so it is not stale: it is simply not counted.
export function goldPriceIsStale(entries: readonly GoldEntry[], localToday: string): boolean {
  const latest = latestPriceUpdate(entries);
  return latest !== null && isValuationStale(latest.occurredOn, localToday);
}

// The first local date on which the grams held would be negative, or null when the holding never goes below zero.
// Entries on the same date are judged together, as the database does. Used to refuse an oversell before it is sent.
export function firstOversellDate(entries: readonly GoldEntry[]): string | null {
  const days = [...new Set(entries.map((entry) => entry.occurredOn))].sort();
  for (const day of days) {
    if (gramsHeldOn(entries, day) < BigInt(0)) return day;
  }
  return null;
}

// Decision B (#110): the starting holding is the earliest entry of the account. "missing" means other entries exist with
// no starting holding (the starting holding was deleted or never recorded). "before-start" means an entry is dated before
// the starting holding (a buy, sell or price, or the starting holding moved after one). Same-day entries are allowed.
export type StartingHoldingProblem =
  | { kind: "missing" }
  | { kind: "before-start"; startingOn: string };

export function startingHoldingProblem(entries: readonly GoldEntry[]): StartingHoldingProblem | null {
  const others = entries.filter((entry) => entry.kind !== "starting");
  if (others.length === 0) return null;
  const starting = entries.find((entry) => entry.kind === "starting");
  if (!starting) return { kind: "missing" };
  const earliest = others.reduce((min, entry) => (entry.occurredOn < min ? entry.occurredOn : min), others[0].occurredOn);
  return earliest < starting.occurredOn ? { kind: "before-start", startingOn: starting.occurredOn } : null;
}
