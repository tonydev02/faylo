import assert from "node:assert/strict";
import test from "node:test";
import { budgetRefusalText, monthlyBudgetHref, parseBudgetRefusal } from "../src/lib/categories/budget-refusal.ts";

// #145: the database refusals of the monthly budget rule, read from the error the Supabase client returns.
// #200: the two-layer refusals (parent below its subcategories, subcategory over its parent) with the approved wording.

const NAMES = { categoryName: "Monthly budget" };

test("the monthly-below refusal reads its minimum from the detail", () => {
  const refusal = parseBudgetRefusal({
    code: "23514",
    message: "monthly_budget_below_category_budgets",
    details: '{"minimum_jpy": 235920}',
  });
  assert.deepEqual(refusal, { kind: "monthly_below_categories", minimumJpy: "235920" });
  assert.equal(budgetRefusalText(refusal, NAMES).message, "At least ¥235,920, the sum of this period's category budgets.");
  assert.equal(budgetRefusalText(refusal, NAMES).action, null);
});

test("the categories-over refusal reads the excess and both totals, and links to the monthly budget", () => {
  const refusal = parseBudgetRefusal({
    code: "23514",
    message: "category_budgets_exceed_monthly_budget",
    details: '{"over_by_jpy": 4000, "monthly_budget_jpy": 240000, "category_budgets_jpy": 244000}',
  });
  assert.deepEqual(refusal, {
    kind: "categories_exceed_monthly",
    overByJpy: "4000",
    monthlyBudgetJpy: "240000",
    categoryBudgetsJpy: "244000",
  });
  const text = budgetRefusalText(refusal, NAMES);
  assert.equal(text.message, "This puts category budgets ¥4,000 over your ¥240,000 monthly budget.");
  assert.equal(text.action.label, "Raise the monthly budget first.");
});

test("other errors, other SQLSTATEs and malformed details are not refusals of the rule", () => {
  assert.equal(parseBudgetRefusal({ code: "42501", message: "monthly_budget_below_category_budgets", details: '{"minimum_jpy": 1}' }), null);
  assert.equal(parseBudgetRefusal({ code: "23514", message: "monthly_budgets_period_key", details: null }), null);
  assert.equal(parseBudgetRefusal({ code: "23514", message: "monthly_budget_below_category_budgets", details: "not json" }), null);
  assert.equal(parseBudgetRefusal({ code: "23514", message: "monthly_budget_below_category_budgets", details: '{"minimum_jpy": -1}' }), null);
  assert.equal(parseBudgetRefusal({ code: "23514", message: "category_budgets_exceed_monthly_budget", details: '{"over_by_jpy": 1}' }), null);
});

test("the link goes to the monthly drawer of the period, by its YYYY-MM", () => {
  assert.equal(monthlyBudgetHref("2026-12-01"), "/categories?month=2026-12&selected=monthly");
});

test("a parent below its subcategories reads the three amounts and the approved wording", () => {
  const refusal = parseBudgetRefusal({
    code: "23514",
    message: "parent_budget_below_subcategory_budgets",
    details: '{"minimum_jpy": 49000, "subcategory_budgets_jpy": 49000, "parent_budget_jpy": 45000}',
  });
  assert.deepEqual(refusal, { kind: "parent_below_subcategories", minimumJpy: "49000", subcategoryBudgetsJpy: "49000", parentBudgetJpy: "45000" });
  const text = budgetRefusalText(refusal, { categoryName: "Food & Drinks" });
  assert.equal(text.message, "Food & Drinks has ¥49,000 in subcategory budgets. Set at least ¥49,000, or lower a subcategory first.");
  assert.deepEqual(text.action, { label: "Review subcategory budgets", target: "subcategories" });
});

test("a subcategory that takes the sum over its parent reads the approved wording with the amounts the database sent", () => {
  const refusal = parseBudgetRefusal({
    code: "23514",
    message: "subcategory_budget_exceeds_parent_budget",
    details: '{"parent_budget_jpy": 50000, "other_subcategory_budgets_jpy": 40000, "subcategory_budget_jpy": 12000, "over_by_jpy": 2000}',
  });
  assert.equal(refusal.kind, "subcategory_over_parent");
  const text = budgetRefusalText(refusal, { categoryName: "Lunch", parentName: "Food & Drinks", parentId: "p" });
  assert.equal(text.message, "Food & Drinks’ subcategory budgets would add up to ¥52,000, more than its ¥50,000 budget. Lower another subcategory by ¥2,000, or raise Food & Drinks’ budget to ¥52,000 first.");
  assert.deepEqual(text.action, { label: "Open Food & Drinks", target: "parent" });
});

test("a subcategory refusal with a missing amount is not read as a refusal", () => {
  assert.equal(parseBudgetRefusal({ code: "23514", message: "subcategory_budget_exceeds_parent_budget", details: '{"parent_budget_jpy": 50000}' }), null);
  assert.equal(parseBudgetRefusal({ code: "23514", message: "parent_budget_below_subcategory_budgets", details: "not json" }), null);
});

// #192: the default refusals (scope "default"), the reset refusals, and the refusals of a blocked month (the default change
// was refused by a later or earlier month with a custom value). The amounts come from the database; these texts only word them.

const FOOD = { categoryName: "Food & Drinks" };
const LUNCH = { categoryName: "Lunch", parentName: "Food & Drinks", parentId: "p1" };

test("a default refusal carries scope default for all four kinds and reads with the default wording (F1-F4)", () => {
  const overall = parseBudgetRefusal({ code: "23514", message: "monthly_budget_below_category_budgets", details: '{"minimum_jpy": 12000, "scope": "default"}' });
  assert.deepEqual(overall, { kind: "monthly_below_categories", minimumJpy: "12000", scope: "default" });
  assert.equal(budgetRefusalText(overall, NAMES).message, "At least ¥12,000, the sum of your category defaults.");
  assert.equal(budgetRefusalText(overall, NAMES).action, null);

  const categories = parseBudgetRefusal({ code: "23514", message: "category_budgets_exceed_monthly_budget", details: '{"over_by_jpy": 4000, "monthly_budget_jpy": 240000, "category_budgets_jpy": 244000, "scope": "default"}' });
  assert.equal(categories.scope, "default");
  const categoriesText = budgetRefusalText(categories, NAMES);
  assert.equal(categoriesText.message, "This puts category defaults ¥4,000 over your ¥240,000 default monthly budget.");
  assert.deepEqual(categoriesText.action, { label: "Raise the default monthly budget first.", target: "monthly" });

  const parent = parseBudgetRefusal({ code: "23514", message: "parent_budget_below_subcategory_budgets", details: '{"minimum_jpy": 49000, "subcategory_budgets_jpy": 49000, "parent_budget_jpy": 45000, "scope": "default"}' });
  assert.deepEqual(parent, { kind: "parent_below_subcategories", minimumJpy: "49000", subcategoryBudgetsJpy: "49000", parentBudgetJpy: "45000", scope: "default" });
  const parentText = budgetRefusalText(parent, FOOD);
  assert.equal(parentText.message, "Food & Drinks has ¥49,000 in subcategory defaults. Set at least ¥49,000, or lower a subcategory default first.");
  assert.deepEqual(parentText.action, { label: "Review subcategory budgets", target: "subcategories" });

  const sub = parseBudgetRefusal({ code: "23514", message: "subcategory_budget_exceeds_parent_budget", details: '{"parent_budget_jpy": 50000, "other_subcategory_budgets_jpy": 40000, "subcategory_budget_jpy": 12000, "over_by_jpy": 2000, "scope": "default"}' });
  assert.equal(sub.scope, "default");
  const subText = budgetRefusalText(sub, LUNCH);
  assert.equal(subText.message, "Food & Drinks’ subcategory defaults would add up to ¥52,000, more than its ¥50,000 default. Lower another subcategory default by ¥2,000, or raise Food & Drinks’ default to ¥52,000 first.");
  assert.deepEqual(subText.action, { label: "Open Food & Drinks", target: "parent" });
});

test("a reset refusal reads with the reset wording, and a default refusal keeps its own wording over a reset cause (R1-R4)", () => {
  const overall = parseBudgetRefusal({ code: "23514", message: "monthly_budget_below_category_budgets", details: '{"minimum_jpy": 12000}' });
  const reset = { cause: "reset" };
  assert.equal(budgetRefusalText(overall, NAMES, reset).message, "The default is below ¥12,000, the sum of this period’s category budgets. Lower a category budget first, or keep the custom value.");
  assert.equal(budgetRefusalText(overall, NAMES, reset).action, null);

  const categories = parseBudgetRefusal({ code: "23514", message: "category_budgets_exceed_monthly_budget", details: '{"over_by_jpy": 4000, "monthly_budget_jpy": 240000, "category_budgets_jpy": 244000}' });
  assert.equal(budgetRefusalText(categories, NAMES, reset).message, "With the default, category budgets would be ¥4,000 over your ¥240,000 monthly budget.");
  assert.deepEqual(budgetRefusalText(categories, NAMES, reset).action, { label: "Raise the monthly budget first.", target: "monthly" });

  const parent = parseBudgetRefusal({ code: "23514", message: "parent_budget_below_subcategory_budgets", details: '{"minimum_jpy": 49000, "subcategory_budgets_jpy": 49000, "parent_budget_jpy": 45000}' });
  assert.equal(budgetRefusalText(parent, FOOD, reset).message, "Food & Drinks’ default is ¥45,000, less than its ¥49,000 in subcategory budgets. Lower a subcategory first, or keep the custom value.");
  assert.deepEqual(budgetRefusalText(parent, FOOD, reset).action, { label: "Review subcategory budgets", target: "subcategories" });

  const sub = parseBudgetRefusal({ code: "23514", message: "subcategory_budget_exceeds_parent_budget", details: '{"parent_budget_jpy": 50000, "other_subcategory_budgets_jpy": 40000, "subcategory_budget_jpy": 12000, "over_by_jpy": 2000}' });
  assert.equal(budgetRefusalText(sub, LUNCH, reset).message, "With the default, Food & Drinks’ subcategory budgets would add up to ¥52,000, more than its ¥50,000 budget. Lower another subcategory by ¥2,000, or raise Food & Drinks’ budget to ¥52,000 first.");
  assert.deepEqual(budgetRefusalText(sub, LUNCH, reset).action, { label: "Open Food & Drinks", target: "parent" });

  const defaultScoped = parseBudgetRefusal({ code: "23514", message: "monthly_budget_below_category_budgets", details: '{"minimum_jpy": 12000, "scope": "default"}' });
  assert.equal(budgetRefusalText(defaultScoped, NAMES, reset).message, "At least ¥12,000, the sum of your category defaults.");
});

const blockedDetail = (fields) => ({ code: "23514", message: "default_budget_blocked_by_period", details: JSON.stringify(fields) });
const CATEGORIES_BREACH = { period_key: "2026-11-01", rule: "category_budgets_exceed_monthly_budget", over_by_jpy: 1000, monthly_budget_jpy: 10000, category_budgets_jpy: 11000 };
const PARENT_BREACH = { period_key: "2026-11-01", rule: "parent_budget_below_subcategory_budgets", category_id: "p1", minimum_jpy: 5000, subcategory_budgets_jpy: 5000, parent_budget_jpy: 4000 };
const EDITING_OVERALL = { editing: { target: "monthly" }, currentPeriodKey: "2026-12-01" };
const EDITING_PARENT = { editing: { target: "category", categoryId: "p1" }, currentPeriodKey: "2026-12-01" };
const EDITING_SUB = { editing: { target: "category", categoryId: "l1" }, currentPeriodKey: "2026-12-01" };

test("a blocked month reads its breach, and a categories rule when editing a category offers the link (K1, K2)", () => {
  const refusal = parseBudgetRefusal(blockedDetail(CATEGORIES_BREACH));
  assert.deepEqual(refusal, {
    kind: "blocked_by_period",
    periodKey: "2026-11-01",
    breach: { kind: "categories_exceed_monthly", overByJpy: "1000", monthlyBudgetJpy: "10000", categoryBudgetsJpy: "11000" },
    categoryId: null,
  });
  const k1 = budgetRefusalText(refusal, NAMES, { editing: { target: "category", categoryId: "g1" }, currentPeriodKey: "2026-12-01" });
  assert.equal(k1.message, "November 2026 has a monthly budget of ¥10,000, lower than these category budgets (¥11,000). Raise November’s budget first.");
  assert.deepEqual(k1.action, { label: "Open November 2026", target: "monthly", periodKey: "2026-11-01" });

  const k2 = budgetRefusalText(refusal, NAMES, EDITING_OVERALL);
  assert.equal(k2.message, "November 2026 has ¥11,000 in category budgets, more than this ¥10,000 monthly budget. Set at least ¥11,000, or lower a category budget in November first.");
  assert.equal(k2.action, null);
});

test("a blocked month's parent rule offers the subcategories when that parent is edited (K3) and the parent when a subcategory is (K4)", () => {
  const refusal = parseBudgetRefusal(blockedDetail(PARENT_BREACH));
  assert.deepEqual(refusal, {
    kind: "blocked_by_period",
    periodKey: "2026-11-01",
    breach: { kind: "parent_below_subcategories", minimumJpy: "5000", subcategoryBudgetsJpy: "5000", parentBudgetJpy: "4000" },
    categoryId: "p1",
  });
  const k3 = budgetRefusalText(refusal, FOOD, EDITING_PARENT);
  assert.equal(k3.message, "November 2026 has ¥5,000 in Food & Drinks’ subcategory budgets, more than its ¥4,000 budget. Set at least ¥5,000, or lower a subcategory in November first.");
  assert.deepEqual(k3.action, { label: "Open November 2026", target: "subcategories", periodKey: "2026-11-01" });

  const k4 = budgetRefusalText(refusal, LUNCH, EDITING_SUB);
  assert.equal(k4.message, "In November 2026, Food & Drinks’ subcategory budgets would add up to ¥5,000, more than its ¥4,000 budget. Raise Food & Drinks’ budget in November first.");
  assert.deepEqual(k4.action, { label: "Open November 2026", target: "parent", periodKey: "2026-11-01" });
});

test("a later blocking month links to that month and still offers this month only (K1-K4)", () => {
  const later = { period_key: "2026-12-01" };
  const k1 = parseBudgetRefusal(blockedDetail({ ...CATEGORIES_BREACH, ...later, period_key: "2026-12-01" }));
  const k1Text = budgetRefusalText(k1, NAMES, { editing: { target: "category", categoryId: "g1" }, currentPeriodKey: "2026-11-01" });
  assert.equal(k1Text.message, "December 2026 has a monthly budget of ¥10,000, lower than these category budgets (¥11,000). Raise December’s budget first. You can also choose “This month only”.");
  assert.deepEqual(k1Text.action, { label: "Open December 2026", target: "monthly", periodKey: "2026-12-01" });

  const k2Text = budgetRefusalText(parseBudgetRefusal(blockedDetail({ ...CATEGORIES_BREACH, period_key: "2026-12-01" })), NAMES, { editing: { target: "monthly" }, currentPeriodKey: "2026-11-01" });
  assert.equal(k2Text.message, "December 2026 has ¥11,000 in category budgets, more than this ¥10,000 monthly budget. Set at least ¥11,000, or lower a category budget in December first. You can also choose “This month only”.");
  assert.deepEqual(k2Text.action, { label: "Open December 2026", target: "list", periodKey: "2026-12-01" });

  const k3Text = budgetRefusalText(parseBudgetRefusal(blockedDetail({ ...PARENT_BREACH, period_key: "2026-12-01" })), FOOD, { editing: { target: "category", categoryId: "p1" }, currentPeriodKey: "2026-11-01" });
  assert.equal(k3Text.message, "December 2026 has ¥5,000 in Food & Drinks’ subcategory budgets, more than its ¥4,000 budget. Set at least ¥5,000, or lower a subcategory in December first. You can also choose “This month only”.");
  assert.deepEqual(k3Text.action, { label: "Open December 2026", target: "subcategories", periodKey: "2026-12-01" });

  const k4Text = budgetRefusalText(parseBudgetRefusal(blockedDetail({ ...PARENT_BREACH, period_key: "2026-12-01" })), LUNCH, { editing: { target: "category", categoryId: "l1" }, currentPeriodKey: "2026-11-01" });
  assert.equal(k4Text.message, "In December 2026, Food & Drinks’ subcategory budgets would add up to ¥5,000, more than its ¥4,000 budget. Raise Food & Drinks’ budget in December first. You can also choose “This month only”.");
  assert.deepEqual(k4Text.action, { label: "Open December 2026", target: "parent", periodKey: "2026-12-01" });
});

test("a blocking month more than 12 months ahead has no link and reads the choice of this month only (K1, #231)", () => {
  const far = budgetRefusalText(parseBudgetRefusal(blockedDetail({ ...CATEGORIES_BREACH, period_key: "2026-12-01" })), NAMES, { editing: { target: "category", categoryId: "g1" }, currentPeriodKey: "2025-11-01" });
  assert.equal(far.message, "December 2026 has a monthly budget of ¥10,000, lower than these category budgets (¥11,000). Choose “This month only”, or enter another amount.");
  assert.equal(far.action, null);
});

test("the link of a blocked month opens that month, not the form's month", () => {
  const refusal = parseBudgetRefusal(blockedDetail(CATEGORIES_BREACH));
  assert.equal(budgetRefusalText(refusal, NAMES, EDITING_OVERALL).action, null);
  assert.equal(budgetRefusalText(refusal, NAMES, { editing: { target: "category", categoryId: "g1" }, currentPeriodKey: "2026-12-01" }).action.periodKey, "2026-11-01");
});

test("a malformed blocked-month detail is not read as a refusal", () => {
  assert.equal(parseBudgetRefusal(blockedDetail({ rule: "category_budgets_exceed_monthly_budget", over_by_jpy: 1, monthly_budget_jpy: 1, category_budgets_jpy: 2 })), null);
  assert.equal(parseBudgetRefusal(blockedDetail({ ...CATEGORIES_BREACH, period_key: "2026-11-15" })), null);
  assert.equal(parseBudgetRefusal(blockedDetail({ ...CATEGORIES_BREACH, rule: "something_else" })), null);
  assert.equal(parseBudgetRefusal(blockedDetail({ ...CATEGORIES_BREACH, category_budgets_jpy: undefined })), null);
  assert.equal(parseBudgetRefusal(blockedDetail({ ...PARENT_BREACH, category_id: undefined })), null);
});
