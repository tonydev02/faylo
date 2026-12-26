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
