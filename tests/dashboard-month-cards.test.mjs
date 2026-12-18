import assert from "node:assert/strict";
import test from "node:test";
import { activityDateLabel, budgetShareText, buildBudgetRanking, buildSpendingBreakdown, compactJpy } from "../src/lib/dashboard/month-cards.ts";
import { calculateBudgetProgress } from "../src/lib/dashboard/presentation.ts";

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

test("largest category percentage uses the total resolved JPY spending, two decimals as in the mockup's Travel 32.8%", () => {
  const breakdown = buildSpendingBreakdown([
    row("b", "Travel", { resolvedJpyTotal: "185000" }),
    row("a", "Housing", { resolvedJpyTotal: "132000" }),
    row("e", "Other", { resolvedJpyTotal: "123340" }),
    row("c", "Groceries", { resolvedJpyTotal: "84320" }),
    row("d", "Transport", { resolvedJpyTotal: "38800" }),
  ]);
  assert.equal(breakdown.totalJpy, "563460");
  assert.deepEqual(breakdown.largest, { label: "Travel", jpy: "185000", percent: "32.83", incomplete: false });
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

test("an incomplete budget ranks by its converted lower bound alongside complete budgets and is still marked incomplete", () => {
  const ranking = buildBudgetRanking([
    budgeted("h", "Housing", "100000", "900000", { resolvedTransactionCount: 2, unresolvedTransactionCount: 1, includedTransactionCount: 3 }),
    budgeted("g", "Groceries", "90000", "84320"),
    budgeted("t", "Transport", "70000", "38800"),
    budgeted("d", "Dining", "100000", "50000"),
  ]);
  assert.deepEqual(ranking.items.map((item) => item.label), ["Housing", "Groceries", "Transport"]);
  assert.equal(ranking.items[0].progress.status, "incomplete");
  assert.equal(ranking.incompleteCount, 1);
  assert.equal(ranking.unresolvedTransactionCount, 1);
  const incomplete = buildBudgetRanking([budgeted("h", "Housing", "100000", "900000", { resolvedTransactionCount: 2, unresolvedTransactionCount: 1, includedTransactionCount: 3 })]);
  assert.equal(incomplete.items[0].progress.status, "incomplete");
});

test("an incomplete budget at 120% of its limit on converted spending outranks a complete budget at 10%", () => {
  const ranking = buildBudgetRanking([
    budgeted("d", "Dining", "100000", "10000"),
    budgeted("h", "Housing", "100000", "120000", { resolvedTransactionCount: 1, unresolvedTransactionCount: 1, includedTransactionCount: 2 }),
  ]);
  assert.deepEqual(ranking.items.map((item) => item.label), ["Housing", "Dining"]);
  assert.equal(ranking.items[0].progress.status, "incomplete");
  assert.equal(ranking.items[1].progress.status, "complete");
  assert.equal(ranking.incompleteCount, 1);
});

test("an incomplete budget with no resolved spending is unknown and ranks after every known share", () => {
  const ranking = buildBudgetRanking([
    budgeted("u", "Unknown", "50000", null, { resolvedTransactionCount: 0, unresolvedTransactionCount: 1, includedTransactionCount: 1 }),
    budgeted("d", "Dining", "100000", "10000"),
    budgeted("t", "Transport", "70000", "38800"),
  ]);
  assert.deepEqual(ranking.items.map((item) => item.label), ["Transport", "Dining", "Unknown"]);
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

test("an all-unconverted category is unknown rather than zero and stays out of the total", () => {
  const breakdown = buildSpendingBreakdown([
    row("b", "Travel", { resolvedJpyTotal: null, resolvedTransactionCount: 0, unresolvedTransactionCount: 2, includedTransactionCount: 2 }),
    row("a", "Housing", { resolvedJpyTotal: "132000" }),
  ]);
  assert.equal(breakdown.totalJpy, "132000");
  assert.equal(breakdown.incomplete, true);
  assert.deepEqual(breakdown.slices.map((slice) => [slice.label, slice.jpy, slice.incomplete]), [
    ["Housing", "132000", false],
    ["Travel", null, true],
  ]);
  assert.equal(breakdown.largest.label, "Housing");
});

test("Other is flagged incomplete when a hidden category is incomplete, and stays unknown when every hidden category is unconverted", () => {
  const top = [
    row("a", "Housing", { resolvedJpyTotal: "500000" }),
    row("b", "Travel", { resolvedJpyTotal: "400000" }),
    row("c", "Groceries", { resolvedJpyTotal: "300000" }),
    row("d", "Transport", { resolvedJpyTotal: "200000" }),
    row("e", "Books", { resolvedJpyTotal: "100000" }),
  ];
  const withIncompleteHidden = buildSpendingBreakdown([
    ...top,
    row("f", "Dining", { resolvedJpyTotal: "50000", resolvedTransactionCount: 1, unresolvedTransactionCount: 1, includedTransactionCount: 2 }),
  ]);
  assert.deepEqual(withIncompleteHidden.slices[5], { key: "other", label: "Other", jpy: "50000", incomplete: true, categoryCount: 1 });

  const allUnknownHidden = buildSpendingBreakdown([
    ...top,
    row("f", "Dining", { resolvedJpyTotal: null, resolvedTransactionCount: 0, unresolvedTransactionCount: 1, includedTransactionCount: 1 }),
  ]);
  assert.deepEqual(allUnknownHidden.slices[5], { key: "other", label: "Other", jpy: null, incomplete: true, categoryCount: 1 });
});

test("a budget with no converted spending is unknown and ranks after budgets with a known lower bound", () => {
  const ranking = buildBudgetRanking([
    budgeted("g", "Groceries", "90000", "84320"),
    budgeted("h", "Housing", "100000", "900000", { resolvedTransactionCount: 2, unresolvedTransactionCount: 1, includedTransactionCount: 3 }),
    budgeted("u", "Unconverted", "100000", null, { resolvedTransactionCount: 0, unresolvedTransactionCount: 2, includedTransactionCount: 2 }),
  ]);
  assert.deepEqual(ranking.items.map((item) => item.label), ["Housing", "Groceries", "Unconverted"]);
  assert.equal(ranking.items[2].progress.status, "incomplete");
  assert.equal(ranking.items[2].progress.resolvedJpyTotal, null);
});

test("the two-decimal budget share truncates the hundredths from calculateBudgetProgress instead of rounding", () => {
  const share = (spent, limit) => budgetShareText(calculateBudgetProgress({
    limitJpy: limit, resolvedJpyTotal: spent, resolvedTransactionCount: 1, unresolvedTransactionCount: 0, includedTransactionCount: 1,
  }));
  assert.equal(share("99960", "100000"), "99.96");
  assert.equal(share("138000", "140000"), "98.57");
  assert.equal(share("0", "0"), null);
  assert.equal(budgetShareText(calculateBudgetProgress({ limitJpy: "5000", resolvedJpyTotal: null, resolvedTransactionCount: 0, unresolvedTransactionCount: 1, includedTransactionCount: 1 })), null);
});

test("activity dates drop the year in the current year and keep it otherwise", () => {
  assert.equal(activityDateLabel("2026-12-15", "2026-12-18"), "Dec 15");
  assert.equal(activityDateLabel("2025-12-15", "2026-12-18"), "Dec 15, 2025");
});

test("compact yen uses thousands below one million and never prints 1000k", () => {
  assert.equal(compactJpy("563460"), "¥563k");
  assert.equal(compactJpy("1200"), "¥1k");
  assert.equal(compactJpy("500"), "¥500");
  assert.equal(compactJpy("999499"), "¥999k");
  assert.equal(compactJpy("999500"), "¥1.0M");
  assert.equal(compactJpy("1234567"), "¥1.2M");
});
