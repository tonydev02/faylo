import assert from "node:assert/strict";
import test from "node:test";
import { activityDateLabel, budgetShareText, buildBudgetRanking, buildSpendingBreakdown, categoriesHref, compactJpy, sliceShare } from "../src/lib/dashboard/month-cards.ts";
import { calculateBudgetProgress } from "../src/lib/dashboard/presentation.ts";

function row(categoryId, categoryName, overrides = {}) {
  return {
    categoryId,
    parentCategoryId: null,
    categoryName,
    parentCategoryName: null,
    isArchived: false,
    nativeTotals: [],
    includedTransactionCount: 1,
    resolvedTotalJpy: "0",
    resolvedTransactionCount: 1,
    unresolvedTransactionCount: 0,
    ownBudgetJpy: null,
    budgetInEffectJpy: null,
    budgetSource: null,
    budgetIsCustom: false,
    defaultBudgetJpy: null,
    asOf: "2026-12-17T00:00:00.000Z",
    ...overrides,
  };
}

test("spending donut shows the top 5 categories by resolved JPY and groups the rest as Other", () => {
  const breakdown = buildSpendingBreakdown([
    row("a", "Housing", { resolvedTotalJpy: "132000" }),
    row("b", "Travel", { resolvedTotalJpy: "185000" }),
    row("c", "Groceries", { resolvedTotalJpy: "84320" }),
    row("d", "Transport", { resolvedTotalJpy: "38800" }),
    row("e", "Dining", { resolvedTotalJpy: "5000" }),
    row("f", "Books", { resolvedTotalJpy: "7000" }),
    row("g", "Gifts", { resolvedTotalJpy: "3000" }),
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
    row("b", "Travel", { resolvedTotalJpy: "185000" }),
    row("a", "Housing", { resolvedTotalJpy: "132000" }),
    row("e", "Other", { resolvedTotalJpy: "123340" }),
    row("c", "Groceries", { resolvedTotalJpy: "84320" }),
    row("d", "Transport", { resolvedTotalJpy: "38800" }),
  ]);
  assert.equal(breakdown.totalJpy, "563460");
  assert.deepEqual(breakdown.largest, { label: "Travel", jpy: "185000", percent: "32.83", incomplete: false });
  assert.equal(breakdown.incomplete, false);
});

test("spending with an unresolved conversion is marked incomplete and its largest share is not definitive", () => {
  const breakdown = buildSpendingBreakdown([
    row("b", "Travel", { resolvedTotalJpy: "185000", resolvedTransactionCount: 2, unresolvedTransactionCount: 1, includedTransactionCount: 3 }),
    row("a", "Housing", { resolvedTotalJpy: "132000" }),
  ]);
  assert.equal(breakdown.incomplete, true);
  assert.equal(breakdown.largest.incomplete, true);
  assert.equal(breakdown.slices[0].incomplete, true);
  assert.equal(breakdown.slices[1].incomplete, false);
});

test("categories without included spending are left out and a month with none has no largest category", () => {
  const breakdown = buildSpendingBreakdown([
    row("a", "Housing", { resolvedTotalJpy: null, resolvedTransactionCount: 0, includedTransactionCount: 0, budgetInEffectJpy: "140000" }),
  ]);
  assert.deepEqual(breakdown.slices, []);
  assert.equal(breakdown.largest, null);
  assert.equal(breakdown.totalJpy, "0");
});

test("multi-currency rows of one category are counted once", () => {
  const breakdown = buildSpendingBreakdown([
    row("a", "Housing", { currencyCode: "JPY", nativeTotal: "100000", resolvedTotalJpy: "130000", includedTransactionCount: 2 }),
    row("a", "Housing", { currencyCode: "VND", nativeTotal: "2000000", resolvedTotalJpy: "130000", includedTransactionCount: 2 }),
  ]);
  assert.deepEqual(breakdown.slices.map((slice) => [slice.label, slice.jpy]), [["Housing", "130000"]]);
  assert.equal(breakdown.totalJpy, "130000");
});

function budgeted(categoryId, categoryName, limit, spent, overrides = {}) {
  return row(categoryId, categoryName, { budgetInEffectJpy: limit, resolvedTotalJpy: spent, includedTransactionCount: spent === null ? 0 : 1, resolvedTransactionCount: spent === null ? 0 : 1, ...overrides });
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
    row("b", "Travel", { resolvedTotalJpy: null, resolvedTransactionCount: 0, unresolvedTransactionCount: 2, includedTransactionCount: 2 }),
    row("a", "Housing", { resolvedTotalJpy: "132000" }),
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
    row("a", "Housing", { resolvedTotalJpy: "500000" }),
    row("b", "Travel", { resolvedTotalJpy: "400000" }),
    row("c", "Groceries", { resolvedTotalJpy: "300000" }),
    row("d", "Transport", { resolvedTotalJpy: "200000" }),
    row("e", "Books", { resolvedTotalJpy: "100000" }),
  ];
  const withIncompleteHidden = buildSpendingBreakdown([
    ...top,
    row("f", "Dining", { resolvedTotalJpy: "50000", resolvedTransactionCount: 1, unresolvedTransactionCount: 1, includedTransactionCount: 2 }),
  ]);
  assert.deepEqual(withIncompleteHidden.slices[5], { key: "other", label: "Other", jpy: "50000", incomplete: true, categoryCount: 1 });

  const allUnknownHidden = buildSpendingBreakdown([
    ...top,
    row("f", "Dining", { resolvedTotalJpy: null, resolvedTransactionCount: 0, unresolvedTransactionCount: 1, includedTransactionCount: 1 }),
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

test("two layers: the donut has the six largest parents, then Other, each with its share", () => {
  const spent = [["a", "Food", "47600"], ["b", "Housing", "17900"], ["c", "Fun", "17200"], ["d", "Shopping", "14300"], ["e", "Transport", "9800"], ["f", "Subscriptions", "5800"], ["g", "Travel", "4500"], ["h", "Rest", "14000"]];
  const breakdown = buildSpendingBreakdown(spent.map(([id, name, jpy]) => row(id, name, { resolvedTotalJpy: jpy })), 6);
  assert.deepEqual(breakdown.slices.map((slice) => [slice.label, slice.jpy, sliceShare(slice, breakdown)]), [
    ["Food", "47600", "36.30"], ["Housing", "17900", "13.65"], ["Fun", "17200", "13.11"], ["Shopping", "14300", "10.90"], ["Rest", "14000", "10.67"], ["Transport", "9800", "7.47"], ["Other", "10300", "7.85"],
  ]);
  assert.equal(breakdown.slices.at(-1).categoryCount, 2);
  assert.deepEqual(breakdown.largest, { label: "Food", jpy: "47600", percent: "36.30", incomplete: false });
});

test("two layers: a subcategory is counted in its parent only, in the donut, the largest category and the budget left", () => {
  const rows = [
    row("food", "Food", { resolvedTotalJpy: "3000", budgetInEffectJpy: "4000", budgetSource: "subcategories" }),
    row("lunch", "Lunch", { parentCategoryId: "food", parentCategoryName: "Food", resolvedTotalJpy: "3000", budgetInEffectJpy: "4000" }),
    row("pets", "Pets", { resolvedTotalJpy: "3000" }),
  ];
  const breakdown = buildSpendingBreakdown(rows, 6);
  assert.equal(breakdown.totalJpy, "6000");
  assert.deepEqual(breakdown.slices.map((slice) => slice.label), ["Food", "Pets"]);
  // Equal spending: the first by name.
  assert.deepEqual(breakdown.largest, { label: "Food", jpy: "3000", percent: "50.00", incomplete: false });
  const ranking = buildBudgetRanking(rows, 6);
  assert.equal(ranking.budgetedCount, 1);
  assert.deepEqual(ranking.items.map((item) => [item.label, item.progress.remainingJpy]), [["Food", "1000"]]);
});

test("a missing rate leaves the row shares out and keeps the known amounts", () => {
  const breakdown = buildSpendingBreakdown([
    row("t", "Travel", { resolvedTotalJpy: null, resolvedTransactionCount: 0, unresolvedTransactionCount: 2, includedTransactionCount: 2 }),
    row("h", "Housing", { resolvedTotalJpy: "132000" }),
  ], 6);
  assert.deepEqual(breakdown.slices.map((slice) => [slice.label, slice.jpy, sliceShare(slice, breakdown)]), [["Housing", "132000", null], ["Travel", null, null]]);
});

test("two layers: budget progress shows six budgets and counts them all", () => {
  const ranking = buildBudgetRanking(Array.from({ length: 8 }, (_, index) => budgeted(`c${index}`, `C${index}`, "1000", String(100 * (index + 1)))), 6);
  assert.deepEqual(ranking.items.map((item) => item.label), ["C7", "C6", "C5", "C4", "C3", "C2"]);
  assert.equal(ranking.budgetedCount, 8);
});

test("the Categories links carry the period and the parent to expand", () => {
  assert.equal(categoriesHref("2026-12-01", "abc"), "/categories?month=2026-12&open=abc");
  assert.equal(categoriesHref("2026-12-01"), "/categories?month=2026-12");
  assert.equal(categoriesHref(null), "/categories");
});
