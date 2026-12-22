import assert from "node:assert/strict";
import test from "node:test";
import { accountGain } from "../src/lib/investments/gain.ts";
import { gainPresentation } from "../src/lib/investments/gain-presentation.ts";
import { goldCostOn, goldSellPreview, sellReduction } from "../src/lib/gold/cost.ts";
import { goldAddPriceHref, goldSellPreviewText, goldUnknownCostText } from "../src/lib/gold/summary.ts";

// Issue #111: gold cost and gain with average cost. Synthetic entries only; expected values come from the issue's sample
// and the stated rule (round half away from zero, grams in whole milligrams), not from re-running the code under test.
// Entries are given as the repository returns them: grams and yen as exact decimal text.

const AS_OF = "2026-12-22";
let counter = 0;
function entry(fields) {
  counter += 1;
  return {
    id: `e${counter}`,
    accountId: "gold-1",
    grams: null,
    pricePerGram: null,
    totalPaid: null,
    updatedAt: "2026-12-01T00:00:00Z",
    createdAt: `2026-12-01T00:00:${String(counter).padStart(2, "0")}Z`,
    ...fields,
  };
}
const starting = (fields) => entry({ kind: "starting", occurredOn: "2026-09-01", ...fields });
const buy = (fields) => entry({ kind: "buy", occurredOn: "2026-10-20", ...fields });
const sell = (fields) => entry({ kind: "sell", occurredOn: "2026-11-30", ...fields });
const price = (fields) => entry({ kind: "price", occurredOn: "2026-11-12", ...fields });

// The #111 sample: 50 g for 550,000 (Sep 1), 20 g for 290,000 (Oct 20), sell 10 g (Nov 30) at an average of 12,000.
const sample = () => [
  starting({ id: "start", grams: "50", totalPaid: "550000" }),
  buy({ id: "buy", grams: "20", totalPaid: "290000" }),
  sell({ id: "sell", grams: "10" }),
];

test("sample: remaining cost is 720,000 after selling 10 g at an average of 12,000", () => {
  const result = goldCostOn(sample(), AS_OF);
  assert.equal(result.cost, 720000n);
  assert.equal(result.heldMilligrams, 60000n);
  assert.equal(result.unknownEntry, null);
});

test("sample: at 14,850 per g with 60 g held the gain is +171,000 and +23.75%, shown as the Dashboard text", () => {
  const cost = goldCostOn(sample(), AS_OF).cost;
  const value = 60n * 14850n;
  assert.equal(value, 891000n);
  const gain = accountGain({ currencyCode: "JPY", value: value.toString(), cost: cost.toString(), rate: null }).gain;
  assert.equal(gain.amount, "171000");
  assert.equal(gain.percent, "23.75");
  assert.equal(gainPresentation(gain).text, "+¥171,000 · +23.75%");
});

test("a sell preview at the sample's sell date uses the average before the sale: 120,000 removed at 12,000 per g", () => {
  const preview = goldSellPreview(sample().filter((entry) => entry.kind !== "sell"), { occurredOn: "2026-11-30", grams: "10" });
  assert.deepEqual(preview, { kind: "cost", reduction: 120000n, averagePerGram: 12000n });
});

test("missing total paid on the starting holding makes the cost unknown and names the starting holding", () => {
  const entries = [starting({ id: "start", grams: "50" }), buy({ id: "buy", grams: "20", totalPaid: "290000" })];
  const result = goldCostOn(entries, AS_OF);
  assert.equal(result.cost, null);
  assert.deepEqual(result.unknownEntry, { id: "start", kind: "starting", occurredOn: "2026-09-01" });
});

test("missing total paid on a buy makes the cost unknown and names that buy", () => {
  const entries = [starting({ id: "start", grams: "50", totalPaid: "550000" }), buy({ id: "buy", grams: "20" })];
  const result = goldCostOn(entries, AS_OF);
  assert.equal(result.cost, null);
  assert.deepEqual(result.unknownEntry, { id: "buy", kind: "buy", occurredOn: "2026-10-20" });
});

test("the unknown entry is the earliest starting holding or buy without a total paid", () => {
  const entries = [
    starting({ id: "start", grams: "50", totalPaid: "550000" }),
    buy({ id: "late", occurredOn: "2026-11-02", grams: "5" }),
    buy({ id: "early", grams: "20" }),
  ];
  assert.equal(goldCostOn(entries, AS_OF).unknownEntry.id, "early");
});

test("a buy dated after the as-of day does not make the cost unknown", () => {
  const entries = [starting({ id: "start", grams: "50", totalPaid: "550000" }), buy({ grams: "20", occurredOn: "2026-12-30" })];
  const result = goldCostOn(entries, AS_OF);
  assert.equal(result.cost, 550000n);
  assert.equal(result.unknownEntry, null);
});

test("a sell with no total paid is not a cost gap, and price updates never change the cost", () => {
  const entries = [starting({ grams: "50", totalPaid: "550000" }), price({ pricePerGram: "14000" }), sell({ grams: "10" })];
  assert.equal(goldCostOn(entries, AS_OF).cost, 550000n - 110000n);
});

test("editing a buy's total paid recomputes the cost and the sell's reduction", () => {
  const entries = [
    starting({ grams: "50", totalPaid: "550000" }),
    buy({ grams: "20", totalPaid: "300000" }),
    sell({ grams: "10" }),
  ];
  // Cost before the sale 850,000 over 70 g: 10 g removes 850,000 x 10 / 70 = 121,428.57, rounded to 121,429.
  assert.equal(goldCostOn(entries, AS_OF).cost, 728571n);
});

test("editing a sell's grams recomputes its reduction", () => {
  const entries = [starting({ grams: "50", totalPaid: "550000" }), buy({ grams: "20", totalPaid: "290000" }), sell({ grams: "20" })];
  assert.equal(goldCostOn(entries, AS_OF).cost, 600000n);
});

test("setting a missing total paid clears the unknown state", () => {
  const without = [starting({ grams: "50", totalPaid: "550000" }), buy({ id: "buy", grams: "20" })];
  assert.equal(goldCostOn(without, AS_OF).cost, null);
  const withPrice = [starting({ grams: "50", totalPaid: "550000" }), buy({ id: "buy", grams: "20", totalPaid: "290000" })];
  const result = goldCostOn(withPrice, AS_OF);
  assert.equal(result.cost, 840000n);
  assert.equal(result.unknownEntry, null);
});

test("rounding: 1,000 yen for 3 g, selling 1 g removes 333 (333.33 rounds down) and leaves 667 for 2 g", () => {
  const before = goldCostOn([starting({ grams: "3", totalPaid: "1000" })], AS_OF);
  assert.equal(before.cost, 1000n);
  assert.equal(sellReduction(before.cost, before.heldMilligrams, 1000n), 333n);
  const after = goldCostOn([starting({ grams: "3", totalPaid: "1000" }), sell({ grams: "1" })], AS_OF);
  assert.equal(after.cost, 667n);
  assert.equal(after.heldMilligrams, 2000n);
});

test("rounding tie: 5 yen for 2 g, selling 1 g removes round(2.5) = 3 (away from zero) and leaves 2", () => {
  const entries = [starting({ grams: "2", totalPaid: "5" }), sell({ grams: "1" })];
  assert.equal(goldCostOn(entries, AS_OF).cost, 2n);
  assert.equal(sellReduction(5n, 2000n, 1000n), 3n);
});

test("sellReduction is exact integer math: half away from zero, no float error", () => {
  assert.equal(sellReduction(0n, 1000n, 1000n), 0n);
  assert.equal(sellReduction(840000n, 70000n, 10000n), 120000n);
  assert.equal(sellReduction(850000n, 70000n, 10000n), 121429n);
  assert.equal(sellReduction(7n, 2000n, 1000n), 4n, "3.5 rounds up to 4");
  assert.throws(() => sellReduction(100n, 0n, 1000n), RangeError);
});

test("same-day order: starting, then buys, then sells, whatever order the entries arrive in", () => {
  const sameDay = [
    sell({ id: "sell", occurredOn: "2026-09-01", grams: "10" }),
    buy({ id: "buy", occurredOn: "2026-09-01", grams: "20", totalPaid: "290000" }),
    starting({ id: "start", grams: "50", totalPaid: "550000" }),
  ];
  // Starting and buy first: 840,000 over 70 g, so 10 g removes 120,000 and leaves 720,000 for 60 g.
  assert.equal(goldCostOn(sameDay, AS_OF).cost, 720000n);
  assert.equal(goldCostOn(sameDay, AS_OF).heldMilligrams, 60000n);
});

test("a sell preview only sees the entries on or before its date", () => {
  const preview = goldSellPreview(sample(), { occurredOn: "2026-10-01", grams: "10" });
  assert.deepEqual(preview, { kind: "cost", reduction: 110000n, averagePerGram: 11000n });
});

test("a sell preview with more grams than held shows no cost", () => {
  const preview = goldSellPreview(sample().filter((entry) => entry.kind !== "sell"), { occurredOn: "2026-11-30", grams: "71" });
  assert.deepEqual(preview, { kind: "none" });
});

test("a sell preview with empty or invalid grams shows no cost", () => {
  const entries = sample().filter((entry) => entry.kind !== "sell");
  assert.deepEqual(goldSellPreview(entries, { occurredOn: "2026-11-30", grams: "" }), { kind: "none" });
  assert.deepEqual(goldSellPreview(entries, { occurredOn: "2026-11-30", grams: "1.2345" }), { kind: "none" });
});

test("a sell preview never throws during render: a broken stored entry shows no cost line", () => {
  // A starting holding without grams breaks the rule; the pure helper throws, the preview shows nothing.
  const broken = [starting({ id: "start", grams: null, totalPaid: "550000" })];
  assert.deepEqual(goldSellPreview(broken, { occurredOn: "2026-11-30", grams: "10" }), { kind: "none" });
  assert.throws(() => goldCostOn(broken, "2026-11-30"), RangeError);
});

test("a sell preview with an unknown cost names the earliest unknown entry before its date", () => {
  const entries = [starting({ id: "start", grams: "50", totalPaid: "550000" }), buy({ id: "buy", grams: "20" })];
  assert.deepEqual(goldSellPreview(entries, { occurredOn: "2026-11-30", grams: "10" }), {
    kind: "unknown",
    entry: { id: "buy", kind: "buy", occurredOn: "2026-10-20" },
  });
  assert.deepEqual(goldSellPreview(entries, { occurredOn: "2026-10-01", grams: "10" }).kind, "cost", "a buy after the sell date does not block it");
});

test("a sell preview average is rounded for display only: 1,000 yen over 3 g is 333 per g", () => {
  const preview = goldSellPreview([starting({ grams: "3", totalPaid: "1000" })], { occurredOn: "2026-11-30", grams: "1" });
  assert.deepEqual(preview, { kind: "cost", reduction: 333n, averagePerGram: 333n });
});

test("the Sell form line reads as the mockup: Cost −¥120,000 at ¥12,000 per g avg", () => {
  const preview = goldSellPreview(sample().filter((entry) => entry.kind !== "sell"), { occurredOn: "2026-11-30", grams: "10" });
  assert.equal(goldSellPreviewText(preview), "Cost \u2212\u00a5120,000 at \u00a512,000 per g avg");
});

test("the unknown copy names the buy by its short date, or the starting holding", () => {
  assert.equal(goldUnknownCostText({ id: "b", kind: "buy", occurredOn: "2026-10-20" }), "Cost unknown until the Oct 20 buy has a price");
  assert.equal(goldUnknownCostText({ id: "s", kind: "starting", occurredOn: "2026-09-01" }), "Cost unknown until the starting holding has a price");
  const unknown = goldSellPreview([starting({ grams: "5" })], { occurredOn: "2026-11-30", grams: "1" });
  assert.equal(goldSellPreviewText(unknown), "Cost unknown until the starting holding has a price");
  assert.equal(goldSellPreviewText({ kind: "none" }), null);
});

test("the add-price link opens the Accounts page with the account selected and the entry's form open", () => {
  assert.equal(
    goldAddPriceHref("f1111000-0000-4000-8000-000000000001", "f1112000-0000-4000-8000-000000000002"),
    "/accounts?selected=f1111000-0000-4000-8000-000000000001&entry=f1112000-0000-4000-8000-000000000002",
  );
});
