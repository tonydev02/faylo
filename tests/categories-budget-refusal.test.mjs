import assert from "node:assert/strict";
import test from "node:test";
import { budgetRefusalText, monthlyBudgetHref, parseBudgetRefusal } from "../src/lib/categories/budget-refusal.ts";

// #145: the database refusals of the monthly budget rule, read from the error the Supabase client returns.

test("the monthly-below refusal reads its minimum from the detail", () => {
  const refusal = parseBudgetRefusal({
    code: "23514",
    message: "monthly_budget_below_category_budgets",
    details: '{"minimum_jpy": 235920}',
  });
  assert.deepEqual(refusal, { kind: "monthly_below_categories", minimumJpy: "235920" });
  assert.equal(budgetRefusalText(refusal).message, "At least ¥235,920, the sum of this period's category budgets.");
  assert.equal(budgetRefusalText(refusal).actionLabel, null);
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
  const text = budgetRefusalText(refusal);
  assert.equal(text.message, "This puts category budgets ¥4,000 over your ¥240,000 monthly budget.");
  assert.equal(text.actionLabel, "Raise the monthly budget first.");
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
