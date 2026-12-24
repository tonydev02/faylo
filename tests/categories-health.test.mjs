import assert from "node:assert/strict";
import test from "node:test";
import { categoryHealth, healthCounts, healthLine } from "../src/lib/categories/health.ts";
import { budgetSummaryModel, monthlyBudgetSummaryModel } from "../src/lib/categories/figures.ts";

// #155: the Remaining card's health legend. Each budgeted expense category is Healthy (under 80%), Near limit (80% to
// 100% inclusive) or Over (above 100%), the same bands as the usage bars (usage.ts). A category whose spend is not fully
// converted is Over only when its known spend already is; otherwise it is counted as rate missing. Unbudgeted
// categories are in no group. Whole yen, exact arithmetic.

function spend(over = {}) {
  return {
    budgetLimitJpy: null,
    resolvedJpyTotal: null,
    resolvedTransactionCount: 0,
    unresolvedTransactionCount: 0,
    includedTransactionCount: 0,
    natives: [],
    ...over,
  };
}

// A category whose every transaction is converted, with the given budget and spend.
function complete(limit, spent) {
  return spend({
    budgetLimitJpy: limit,
    resolvedJpyTotal: spent,
    resolvedTransactionCount: 1,
    includedTransactionCount: 1,
  });
}

// A budgeted category with one transaction whose rate is missing, and the known part of its spend.
function rateMissing(limit, knownSpent = null) {
  return spend({
    budgetLimitJpy: limit,
    resolvedJpyTotal: knownSpent,
    resolvedTransactionCount: knownSpent === null ? 0 : 1,
    unresolvedTransactionCount: 1,
    includedTransactionCount: knownSpent === null ? 1 : 2,
  });
}

function entry(over) {
  return { archived: false, ...over };
}

test("the bands change at 80.00% and at 100.00%, and 100.01% is over", () => {
  assert.equal(categoryHealth(complete("10000", "7999")), "healthy", "79.99% is healthy");
  assert.equal(categoryHealth(complete("10000", "8000")), "near", "80.00% is near, the lower bound is inclusive");
  assert.equal(categoryHealth(complete("10000", "10000")), "near", "100.00% is still near");
  assert.equal(categoryHealth(complete("10000", "10001")), "over", "100.01% is over");
});

test("a zero budget is over once anything is spent, and healthy while nothing is", () => {
  assert.equal(categoryHealth(complete("0", "0")), "healthy");
  assert.equal(categoryHealth(complete("0", "1")), "over");
});

test("a category with no budget has no health and is in no group", () => {
  assert.equal(categoryHealth(spend({ resolvedJpyTotal: "500", resolvedTransactionCount: 1, includedTransactionCount: 1 })), null);
  const counts = healthCounts([entry(complete("10000", "1000")), entry(spend({ resolvedJpyTotal: "500", resolvedTransactionCount: 1, includedTransactionCount: 1 }))]);
  assert.equal(counts.budgeted, 1);
  assert.equal(counts.healthy, 1);
});

test("a missing rate is over only when the known spend already puts the category over", () => {
  assert.equal(categoryHealth(rateMissing("10000", "12000")), "over", "known spend 120% is already over");
  assert.equal(categoryHealth(rateMissing("10000", "3000")), "rate_missing", "known 30% could still become over");
  assert.equal(categoryHealth(rateMissing("10000", null)), "rate_missing", "nothing converted");
  assert.equal(categoryHealth(rateMissing("0", null)), "rate_missing", "a zero budget with nothing converted is not known over");
});

test("the counts keep zero groups and leave out unbudgeted categories", () => {
  const counts = healthCounts([
    entry(complete("10000", "1000")),
    entry(complete("10000", "1000")),
    entry(complete("10000", "9000")),
    entry(rateMissing("10000", null)),
    entry(spend({ resolvedJpyTotal: "700", resolvedTransactionCount: 1, includedTransactionCount: 1 })),
  ]);
  assert.deepEqual(counts, { budgeted: 4, healthy: 2, near: 1, over: 0, rateMissing: 1 });
});

test("the line says all within budget when none is over and none is missing", () => {
  const counts = { budgeted: 12, healthy: 10, near: 2, over: 0, rateMissing: 0 };
  assert.equal(healthLine(counts, false), "All 12 categories within budget");
  assert.equal(healthLine({ budgeted: 1, healthy: 1, near: 0, over: 0, rateMissing: 0 }, false), "All 1 category within budget");
});

test("the line counts the over categories when some are over, with the total within budget", () => {
  assert.equal(healthLine({ budgeted: 12, healthy: 6, near: 2, over: 4, rateMissing: 0 }, false), "4 of 12 categories over budget");
});

test("the line shows zero over when the total is over budget, so the card and the line agree", () => {
  assert.equal(healthLine({ budgeted: 12, healthy: 10, near: 2, over: 0, rateMissing: 0 }, true), "0 of 12 categories over budget");
});

test("the line adds the rate-missing count, and does not claim all are within while some are unknown", () => {
  assert.equal(healthLine({ budgeted: 12, healthy: 9, near: 1, over: 0, rateMissing: 2 }, false), "No category known over budget · 2 rate missing");
  assert.equal(healthLine({ budgeted: 5, healthy: 2, near: 1, over: 1, rateMissing: 1 }, false), "1 of 5 categories over budget · 1 rate missing");
});

test("the line is absent when no category has a budget", () => {
  assert.equal(healthLine({ budgeted: 0, healthy: 0, near: 0, over: 0, rateMissing: 0 }, false), null);
});

test("the Remaining card with a mix and no monthly budget: legend counts, the line and the outside spending", () => {
  const model = budgetSummaryModel([
    entry(complete("10000", "7000")),
    entry(complete("10000", "9000")),
    entry(complete("10000", "12000")),
    entry(spend({ resolvedJpyTotal: "1500", resolvedTransactionCount: 1, includedTransactionCount: 1 })),
  ]);
  assert.equal(model.remaining.label, "Remaining");
  assert.equal(model.remaining.value, "¥2,000", "budgets ¥30,000 less budgeted spending ¥28,000");
  assert.equal(model.remaining.tone, "green");
  assert.equal(model.remaining.foot, "1 of 3 categories over budget · ¥1,500 outside budgets");
  assert.deepEqual(model.remaining.legend, { budgeted: 3, healthy: 1, near: 1, over: 1, rateMissing: 0 });
});

test("the over state labels the card Over budget with the positive overspend and the same legend", () => {
  const model = budgetSummaryModel([
    entry(complete("10000", "12000")),
    entry(complete("10000", "11000")),
    entry(complete("2000", "1000")),
  ]);
  assert.equal(model.remaining.label, "Over budget");
  assert.equal(model.remaining.value, "¥2,000", "budgets ¥22,000 less spending ¥24,000");
  assert.equal(model.remaining.tone, "red");
  assert.equal(model.remaining.foot, "2 of 3 categories over budget");
  assert.deepEqual(model.remaining.legend, { budgeted: 3, healthy: 1, near: 0, over: 2, rateMissing: 0 });
});

test("all healthy: the card says all are within budget and the legend has zero Near and Over", () => {
  const model = budgetSummaryModel([entry(complete("10000", "1000")), entry(complete("10000", "2000"))]);
  assert.equal(model.remaining.foot, "All 2 categories within budget");
  assert.deepEqual(model.remaining.legend, { budgeted: 2, healthy: 2, near: 0, over: 0, rateMissing: 0 });
});

test("no category budgets: the card keeps its dash and has no legend", () => {
  const model = budgetSummaryModel([entry(spend({ resolvedJpyTotal: "4500", resolvedTransactionCount: 1, includedTransactionCount: 1 }))]);
  assert.equal(model.remaining.value, "—");
  assert.equal(model.remaining.legend, null);
  assert.equal(model.remaining.foot, "¥4,500 outside budgets");
});

test("a missing rate keeps the amount as a dash, and the line names the rate-missing count", () => {
  const model = budgetSummaryModel([entry(complete("10000", "1000")), entry(rateMissing("10000", null))]);
  assert.equal(model.remaining.value, "—");
  assert.equal(model.remaining.legend.rateMissing, 1);
  assert.equal(model.remaining.foot, "No category known over budget · 1 rate missing");
});

test("with a monthly budget the card has the legend, and its line has no outside-budgets suffix", () => {
  const model = monthlyBudgetSummaryModel({
    monthlyLimitJpy: "20000",
    categoryBudgetsJpy: "20000",
    budgetedCount: 2,
    budgetableCount: 2,
    expense: { resolvedJpyTotal: "21000", resolvedTransactionCount: 2, unresolvedTransactionCount: 0, includedTransactionCount: 2, natives: [] },
    coverage: null,
    health: { budgeted: 2, healthy: 0, near: 1, over: 1, rateMissing: 0 },
  });
  assert.equal(model.remaining.label, "Over budget");
  assert.equal(model.remaining.value, "¥1,000");
  assert.equal(model.remaining.foot, "1 of 2 categories over budget");
  assert.deepEqual(model.remaining.legend, { budgeted: 2, healthy: 0, near: 1, over: 1, rateMissing: 0 });
});

test("an unavailable monthly read has no legend, because no category figure is known", () => {
  const model = monthlyBudgetSummaryModel({
    monthlyLimitJpy: "20000",
    categoryBudgetsJpy: "20000",
    budgetedCount: 2,
    budgetableCount: 2,
    expense: null,
    coverage: null,
    health: { budgeted: 2, healthy: 2, near: 0, over: 0, rateMissing: 0 },
  });
  assert.equal(model.remaining.value, "Unavailable");
  assert.equal(model.remaining.legend, null);
});
