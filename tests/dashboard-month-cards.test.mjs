import assert from "node:assert/strict";
import test from "node:test";
import { buildBudgetRanking, buildSpendingBreakdown } from "../src/lib/dashboard/month-cards.ts";

function row(categoryId, categoryName, overrides = {}) {
  return {
    categoryId,
    categoryName,
    parentCategoryName: null,
    currencyCode: "JPY",
    nativeTotal: "0",
    transactionCount: 1,
    resolvedJpyTotal: "0",
    resolvedTransactionCount: 1,
    unresolvedTransactionCount: 0,
    includedTransactionCount: 1,
    budgetLimitJpy: null,
    asOf: "2026-12-17T00:00:00.000Z",
    ...overrides,
  };
}

test("spending donut shows the top 5 categories by resolved JPY and groups the rest as Other", () => {
  const breakdown = buildSpendingBreakdown([
    row("a", "Housing", { resolvedJpyTotal: "132000" }),
    row("b", "Travel", { resolvedJpyTotal: "185000" }),
    row("c", "Groceries", { resolvedJpyTotal: "84320" }),
    row("d", "Transport", { resolvedJpyTotal: "38800" }),
    row("e", "Dining", { resolvedJpyTotal: "5000" }),
    row("f", "Books", { resolvedJpyTotal: "7000" }),
    row("g", "Gifts", { resolvedJpyTotal: "3000" }),
  ]);
  assert.equal(breakdown.totalJpy, "455120");
  assert.deepEqual(breakdown.slices.map((slice) => [slice.label, slice.jpy]), [
    ["Travel", "185000"],
    ["Housing", "132000"],
    ["Groceries", "84320"],
    ["Transport", "38800"],
    ["Books", "7000"],
    ["Other", "8000"],
  ]);
  assert.equal(breakdown.slices.at(-1).categoryCount, 2);
});

test("largest category percentage uses the total resolved JPY spending, matching the mockup's Travel 32.8%", () => {
  const breakdown = buildSpendingBreakdown([
    row("b", "Travel", { resolvedJpyTotal: "185000" }),
    row("a", "Housing", { resolvedJpyTotal: "132000" }),
    row("e", "Other", { resolvedJpyTotal: "123340" }),
    row("c", "Groceries", { resolvedJpyTotal: "84320" }),
    row("d", "Transport", { resolvedJpyTotal: "38800" }),
  ]);
  assert.equal(breakdown.totalJpy, "563460");
  assert.deepEqual(breakdown.largest, { label: "Travel", jpy: "185000", percent: 32.83, incomplete: false });
  assert.equal(breakdown.incomplete, false);
});

test("spending with an unresolved conversion is marked incomplete and its largest share is not definitive", () => {
  const breakdown = buildSpendingBreakdown([
    row("b", "Travel", { resolvedJpyTotal: "185000", resolvedTransactionCount: 2, unresolvedTransactionCount: 1, includedTransactionCount: 3 }),
    row("a", "Housing", { resolvedJpyTotal: "132000" }),
  ]);
  assert.equal(breakdown.incomplete, true);
  assert.equal(breakdown.largest.incomplete, true);
  assert.equal(breakdown.slices[0].incomplete, true);
  assert.equal(breakdown.slices[1].incomplete, false);
});

test("categories without included spending are left out and a month with none has no largest category", () => {
  const breakdown = buildSpendingBreakdown([
    row("a", "Housing", { resolvedJpyTotal: null, resolvedTransactionCount: 0, includedTransactionCount: 0, budgetLimitJpy: "140000" }),
  ]);
  assert.deepEqual(breakdown.slices, []);
  assert.equal(breakdown.largest, null);
  assert.equal(breakdown.totalJpy, "0");
});

test("multi-currency rows of one category are counted once", () => {
  const breakdown = buildSpendingBreakdown([
    row("a", "Housing", { currencyCode: "JPY", nativeTotal: "100000", resolvedJpyTotal: "130000", includedTransactionCount: 2 }),
    row("a", "Housing", { currencyCode: "VND", nativeTotal: "2000000", resolvedJpyTotal: "130000", includedTransactionCount: 2 }),
  ]);
  assert.deepEqual(breakdown.slices.map((slice) => [slice.label, slice.jpy]), [["Housing", "130000"]]);
  assert.equal(breakdown.totalJpy, "130000");
});

function budgeted(categoryId, categoryName, limit, spent, overrides = {}) {
  return row(categoryId, categoryName, { budgetLimitJpy: limit, resolvedJpyTotal: spent, includedTransactionCount: spent === null ? 0 : 1, resolvedTransactionCount: spent === null ? 0 : 1, ...overrides });
}

test("budget progress shows the three budgets with the highest share used, with figures from the existing calculation", () => {
  const ranking = buildBudgetRanking([
    budgeted("t", "Transport", "70000", "38800"),
    budgeted("d", "Dining", "100000", "50000"),
    budgeted("h", "Housing", "140000", "138000"),
    budgeted("g", "Groceries", "90000", "84320"),
    budgeted("x", "Travel", null, "185000"),
  ]);
  assert.deepEqual(ranking.items.map((item) => item.label), ["Housing", "Groceries", "Transport"]);
  assert.equal(ranking.items[0].progress.status, "complete");
  assert.equal(ranking.items[0].progress.percentageLabel, "98.57%");
  assert.equal(ranking.items[0].progress.remainingJpy, "2000");
  assert.equal(ranking.budgetedCount, 4);
  assert.equal(ranking.incompleteCount, 0);
});

test("an incomplete budget is not ranked as definitive: complete budgets come first and it is counted for the footnote", () => {
  const ranking = buildBudgetRanking([
    budgeted("h", "Housing", "100000", "900000", { resolvedTransactionCount: 2, unresolvedTransactionCount: 1, includedTransactionCount: 3 }),
    budgeted("g", "Groceries", "90000", "84320"),
    budgeted("t", "Transport", "70000", "38800"),
    budgeted("d", "Dining", "100000", "50000"),
  ]);
  assert.deepEqual(ranking.items.map((item) => item.label), ["Groceries", "Transport", "Dining"]);
  assert.equal(ranking.incompleteCount, 1);
  assert.equal(ranking.unresolvedTransactionCount, 1);
  const incomplete = buildBudgetRanking([budgeted("h", "Housing", "100000", "900000", { resolvedTransactionCount: 2, unresolvedTransactionCount: 1, includedTransactionCount: 3 })]);
  assert.equal(incomplete.items[0].progress.status, "incomplete");
});

test("no budgets gives an empty ranking", () => {
  const ranking = buildBudgetRanking([row("a", "Housing")]);
  assert.deepEqual(ranking.items, []);
  assert.equal(ranking.budgetedCount, 0);
});

test("a zero budget that has spending ranks above any finite share, and an unspent zero budget ranks last", () => {
  const ranking = buildBudgetRanking([
    budgeted("h", "Housing", "140000", "138000"),
    budgeted("z", "Gifts", "0", "1000"),
    budgeted("n", "Books", "0", "0"),
  ]);
  assert.deepEqual(ranking.items.map((item) => item.label), ["Gifts", "Housing", "Books"]);
  assert.equal(ranking.items[0].progress.status, "zero_limit");
});
