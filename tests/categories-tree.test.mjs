import assert from "node:assert/strict";
import test from "node:test";
import {
  buildExpenseTree,
  buildIncomeTree,
  orderParents,
  spendFromRollup,
  subcategoryPath,
  subcategorySummary,
} from "../src/lib/categories/tree.ts";

// #200: the two-layer list's data. Synthetic ids and yen amounts only. The rollup rows are shaped as
// monthly_category_rollup returns them after parseMonthlyCategoryRollupRow.

const ID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

function rollupRow(over) {
  return {
    categoryId: ID(0),
    parentCategoryId: null,
    categoryName: "x",
    parentCategoryName: null,
    isArchived: false,
    nativeTotals: [],
    includedTransactionCount: 0,
    resolvedTotalJpy: null,
    resolvedTransactionCount: 0,
    unresolvedTransactionCount: 0,
    ownBudgetJpy: null,
    budgetInEffectJpy: null,
    budgetSource: null,
    budgetIsCustom: false,
    defaultBudgetJpy: null,
    asOf: "2026-12-26T00:00:00Z",
    ...over,
  };
}

const food = { id: ID(1), name: "Food & Drinks", kind: "expense", parentId: null, archived: false };
const lunch = { id: ID(2), name: "Lunch", kind: "expense", parentId: ID(1), archived: false };
const dinner = { id: ID(3), name: "Dinner", kind: "expense", parentId: ID(1), archived: false };
const other = { id: ID(4), name: "Other Food & Drinks", kind: "expense", parentId: ID(1), archived: false };
const oldSnack = { id: ID(5), name: "Snacks", kind: "expense", parentId: ID(1), archived: true };
const rent = { id: ID(6), name: "Rent", kind: "expense", parentId: null, archived: false };
const salary = { id: ID(7), name: "Salary", kind: "income", parentId: null, archived: false };
const bonus = { id: ID(8), name: "Bonus", kind: "income", parentId: ID(7), archived: false };

const rollup = [
  // The parent's row carries its subcategories' spend (lunch 8,400 + dinner 9,700 + old snack 1,500) and the sum of the
  // subcategory budgets in effect (lunch 9,000 + dinner 12,000 + archived snack 2,000 = 23,000).
  rollupRow({ categoryId: ID(1), categoryName: "Food & Drinks", resolvedTotalJpy: "19600", resolvedTransactionCount: 4, includedTransactionCount: 4,
    nativeTotals: [{ currencyCode: "JPY", nativeTotal: "19600", transactionCount: 4 }], budgetInEffectJpy: "23000", budgetSource: "subcategories" }),
  rollupRow({ categoryId: ID(2), parentCategoryId: ID(1), categoryName: "Lunch", parentCategoryName: "Food & Drinks", resolvedTotalJpy: "8400",
    resolvedTransactionCount: 2, includedTransactionCount: 2, ownBudgetJpy: "9000", budgetInEffectJpy: "9000" }),
  rollupRow({ categoryId: ID(3), parentCategoryId: ID(1), categoryName: "Dinner", parentCategoryName: "Food & Drinks", resolvedTotalJpy: "9700",
    resolvedTransactionCount: 2, includedTransactionCount: 2, ownBudgetJpy: "12000", budgetInEffectJpy: "12000" }),
  rollupRow({ categoryId: ID(5), parentCategoryId: ID(1), categoryName: "Snacks", parentCategoryName: "Food & Drinks", isArchived: true,
    resolvedTotalJpy: "1500", resolvedTransactionCount: 1, includedTransactionCount: 1, ownBudgetJpy: "2000", budgetInEffectJpy: "2000" }),
  rollupRow({ categoryId: ID(6), categoryName: "Rent", resolvedTotalJpy: "0", resolvedTransactionCount: 0, includedTransactionCount: 0, ownBudgetJpy: "80000", budgetInEffectJpy: "80000", budgetSource: "own" }),
];

const categories = [food, lunch, dinner, other, oldSnack, rent, salary, bonus];

test("subcategoryPath names a subcategory with its parent, as decision 8 asks", () => {
  assert.equal(subcategoryPath("Travel", "Shopping"), "Travel › Shopping");
});

test("a parent row takes the roll-up as it is: its spend already includes its subcategories", () => {
  const tree = buildExpenseTree(categories, rollup);
  const parent = tree.find((row) => row.id === ID(1));
  assert.equal(parent.spend.resolvedJpyTotal, "19600");
  assert.equal(parent.spend.budgetLimitJpy, "23000");
  assert.equal(parent.budgetSource, "subcategories");
  assert.deepEqual(parent.spend.natives, [{ currencyCode: "JPY", amount: "19600" }]);
});

test("subcategories are listed alphabetically with the Other catch-all last, archived ones included", () => {
  const parent = buildExpenseTree(categories, rollup).find((row) => row.id === ID(1));
  assert.deepEqual(parent.subcategories.map((row) => row.name), ["Dinner", "Lunch", "Snacks", "Other Food & Drinks"]);
  assert.equal(parent.subcategories.find((row) => row.name === "Snacks").archived, true);
});

test("a category with no roll-up row is zero and unbudgeted, not missing", () => {
  const tree = buildExpenseTree([food, lunch, rent], []);
  assert.equal(tree.length, 2);
  for (const row of tree) assert.deepEqual(row.spend, { budgetLimitJpy: null, resolvedJpyTotal: null, resolvedTransactionCount: 0, unresolvedTransactionCount: 0, includedTransactionCount: 0, natives: [] });
});

test("a flat category with no subcategories has no subcategory rows (the not-set-up layout)", () => {
  const tree = buildExpenseTree([rent], rollup);
  assert.equal(tree.length, 1);
  assert.deepEqual(tree[0].subcategories, []);
  assert.equal(tree[0].spend.budgetLimitJpy, "80000");
});

test("the subcategory summary counts active subcategories and sums every budget, archived ones included (decision 29)", () => {
  const parent = buildExpenseTree(categories, rollup).find((row) => row.id === ID(1));
  assert.deepEqual(subcategorySummary(parent), { activeCount: 3, budgetedJpy: "23000" });
});

test("a parent with no budgeted subcategories has no budgeted total", () => {
  const parent = buildExpenseTree([food, other], []).find((row) => row.id === ID(1));
  assert.deepEqual(subcategorySummary(parent), { activeCount: 1, budgetedJpy: null });
});

test("budgeted parents come first, most used first, then unbudgeted parents by spend", () => {
  const rows = [
    { id: "a", name: "Alpha", archived: false, spend: { ...spendFromRollup(rollupRow({ resolvedTotalJpy: "5000", budgetInEffectJpy: "10000" })) }, budgetSource: null, subcategories: [] },
    { id: "b", name: "Beta", archived: false, spend: { ...spendFromRollup(rollupRow({ resolvedTotalJpy: "9000", budgetInEffectJpy: "10000" })) }, budgetSource: null, subcategories: [] },
    { id: "c", name: "Gamma", archived: false, spend: { ...spendFromRollup(rollupRow({ resolvedTotalJpy: "100" })) }, budgetSource: null, subcategories: [] },
    { id: "d", name: "Delta", archived: false, spend: { ...spendFromRollup(rollupRow({ resolvedTotalJpy: "700" })) }, budgetSource: null, subcategories: [] },
  ];
  assert.deepEqual(orderParents(rows).map((row) => row.id), ["b", "a", "d", "c"]);
});

test("a subcategory's income is its own row; a parent with no subcategories is its own row", () => {
  const income = new Map([
    [ID(7), { resolvedJpyTotal: "300000", resolvedTransactionCount: 1, unresolvedTransactionCount: 0, includedTransactionCount: 1, natives: [{ currencyCode: "JPY", amount: "300000" }] }],
    [ID(8), { resolvedJpyTotal: "5000", resolvedTransactionCount: 1, unresolvedTransactionCount: 0, includedTransactionCount: 1, natives: [{ currencyCode: "JPY", amount: "5000" }] }],
  ]);
  const tree = buildIncomeTree([salary, bonus, { id: ID(9), name: "Gifts", kind: "income", parentId: null, archived: false }], income);
  assert.equal(tree.length, 2);
  assert.equal(tree[0].subcategories[0].income.resolvedJpyTotal, "5000");
  assert.equal(tree[0].income.resolvedJpyTotal, "305000");
  assert.equal(tree[1].id, ID(9));
  assert.equal(tree[1].income.resolvedJpyTotal, null);
});

test("income parents sum their subcategories' stored totals and counts", () => {
  const sub = { resolvedJpyTotal: "5000", resolvedTransactionCount: 1, unresolvedTransactionCount: 1, includedTransactionCount: 2, natives: [] };
  const ownRow = { resolvedJpyTotal: "300000", resolvedTransactionCount: 1, unresolvedTransactionCount: 0, includedTransactionCount: 1, natives: [] };
  const tree = buildIncomeTree([salary, bonus], new Map([[ID(7), ownRow], [ID(8), sub]]));
  assert.equal(tree[0].income.resolvedJpyTotal, "305000");
  assert.equal(tree[0].income.unresolvedTransactionCount, 1);
  assert.equal(tree[0].income.includedTransactionCount, 3);
});

test("spendFromRollup keeps the database's yen text and native totals as they are", () => {
  const spend = spendFromRollup(rollupRow({ resolvedTotalJpy: "12300", resolvedTransactionCount: 3, unresolvedTransactionCount: 1, includedTransactionCount: 4, budgetInEffectJpy: "15000", nativeTotals: [{ currencyCode: "USD", nativeTotal: "12.50", transactionCount: 2 }] }));
  assert.deepEqual(spend, {
    budgetLimitJpy: "15000",
    resolvedJpyTotal: "12300",
    resolvedTransactionCount: 3,
    unresolvedTransactionCount: 1,
    includedTransactionCount: 4,
    natives: [{ currencyCode: "USD", amount: "12.50" }],
  });
});

// #200 (archived subcategories): an archived subcategory is listed under its parent only in a period where it has a budget
// row or spending. Active subcategories are always listed. The count of active subcategories does not include archived ones.
test("an archived subcategory shows only in a period with a budget row or spending", () => {
  const parent = { id: ID(1), name: "Food", kind: "expense", parentId: null, archived: false, icon: null, tint: null };
  const lunch = { id: ID(2), name: "Lunch", kind: "expense", parentId: ID(1), archived: false, icon: null, tint: null };
  const snacks = { id: ID(3), name: "Snacks", kind: "expense", parentId: ID(1), archived: true, icon: null, tint: null };
  const quiet = { id: ID(4), name: "Old", kind: "expense", parentId: ID(1), archived: true, icon: null, tint: null };
  const categories = [parent, lunch, snacks, quiet];
  const parentRow = rollupRow({ categoryId: ID(1), categoryName: "Food", budgetInEffectJpy: "50000", ownBudgetJpy: "50000" });
  const withBudget = rollupRow({ categoryId: ID(3), parentCategoryId: ID(1), categoryName: "Snacks", isArchived: true, ownBudgetJpy: "2000", budgetInEffectJpy: "2000" });

  const shown = buildExpenseTree(categories, [parentRow, withBudget]);
  assert.deepEqual(shown[0].subcategories.map((sub) => sub.name), ["Lunch", "Snacks"]);
  assert.equal(shown[0].subcategories.find((sub) => sub.name === "Snacks").archived, true);
  assert.ok(!shown[0].subcategories.some((sub) => sub.name === "Old"), "an archived subcategory with no row is hidden");

  const without = buildExpenseTree(categories, [parentRow]);
  assert.deepEqual(without[0].subcategories.map((sub) => sub.name), ["Lunch"]);
  assert.equal(subcategorySummary(without[0]).activeCount, 1);
});

// #191: each row carries its value in effect, whether the month has its own value, and the default beside it.
test("a tree row says whether its budget is inherited, custom or none, archived categories included", () => {
  const parent = { id: ID(40), name: "Home", kind: "expense", parentId: null, archived: false };
  const inherited = { id: ID(41), name: "Inherited", kind: "expense", parentId: ID(40), archived: false };
  const custom = { id: ID(42), name: "Custom", kind: "expense", parentId: ID(40), archived: false };
  const none = { id: ID(43), name: "None", kind: "expense", parentId: ID(40), archived: false };
  const archived = { id: ID(44), name: "Past", kind: "expense", parentId: ID(40), archived: true };
  const [home] = buildExpenseTree([parent, inherited, custom, none, archived], [
    rollupRow({ categoryId: ID(40), budgetInEffectJpy: "12300", budgetSource: "subcategories" }),
    rollupRow({ categoryId: ID(41), parentCategoryId: ID(40), ownBudgetJpy: "5000", budgetInEffectJpy: "5000", budgetSource: "own", defaultBudgetJpy: "5000" }),
    rollupRow({ categoryId: ID(42), parentCategoryId: ID(40), ownBudgetJpy: "7000", budgetInEffectJpy: "7000", budgetSource: "own", budgetIsCustom: true, defaultBudgetJpy: "6000" }),
    rollupRow({ categoryId: ID(44), parentCategoryId: ID(40), isArchived: true, ownBudgetJpy: "300", budgetInEffectJpy: "300", budgetSource: "own", defaultBudgetJpy: "300" }),
  ]);
  const read = (row) => [row.name, row.spend.budgetLimitJpy, row.budgetIsCustom, row.defaultBudgetJpy];
  assert.deepEqual([home, ...home.subcategories].map(read), [
    ["Home", "12300", false, null],
    ["Custom", "7000", true, "6000"],
    ["Inherited", "5000", false, "5000"],
    ["None", null, false, null],
    ["Past", "300", false, "300"],
  ]);
  assert.equal(home.subcategories.find((row) => row.name === "Past").archived, true);
});

// #200 W9: an archived income subcategory shows only in a period where it has income (decision 16). A hidden one has no
// income, so the parent's total is the same with or without it.
test("an archived income subcategory is hidden in a period with no income, and shown with income", () => {
  const employment = { id: ID(20), name: "Employment", kind: "income", parentId: null, archived: false };
  const salaryUnder = { id: ID(21), name: "Salary", kind: "income", parentId: ID(20), archived: false };
  const oldBonus = { id: ID(22), name: "Old bonus", kind: "income", parentId: ID(20), archived: true };
  const received = (amount, count) => ({ resolvedJpyTotal: amount, resolvedTransactionCount: count, unresolvedTransactionCount: 0, includedTransactionCount: count, natives: [] });
  const categories = [employment, salaryUnder, oldBonus];

  const quiet = buildIncomeTree(categories, new Map([[ID(21), received("300000", 1)]]));
  assert.deepEqual(quiet[0].subcategories.map((sub) => sub.name), ["Salary"]);
  assert.equal(quiet[0].income.resolvedJpyTotal, "300000");

  const busy = buildIncomeTree(categories, new Map([[ID(21), received("300000", 1)], [ID(22), received("5000", 1)]]));
  assert.deepEqual(busy[0].subcategories.map((sub) => sub.name), ["Old bonus", "Salary"]);
  assert.equal(busy[0].subcategories[0].archived, true);
  assert.equal(busy[0].income.resolvedJpyTotal, "305000");
});

// #200 W17: "Other <Parent>" is the catch-all, last even after its parent is renamed. Any name starting "Other " sorts last.
test("the Other subcategory stays last after its parent is renamed", () => {
  const home = { id: ID(30), name: "Home", kind: "expense", parentId: null, archived: false };
  const otherHousing = { id: ID(31), name: "Other Housing", kind: "expense", parentId: ID(30), archived: false };
  const utilities = { id: ID(32), name: "Utilities", kind: "expense", parentId: ID(30), archived: false };
  const rentSub = { id: ID(33), name: "Rent", kind: "expense", parentId: ID(30), archived: false };
  const tree = buildExpenseTree([home, otherHousing, utilities, rentSub], []);
  assert.deepEqual(tree[0].subcategories.map((sub) => sub.name), ["Rent", "Utilities", "Other Housing"]);
});
