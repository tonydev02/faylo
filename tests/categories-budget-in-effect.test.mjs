import assert from "node:assert/strict";
import test from "node:test";
import { parseMonthlyBudgetInEffect } from "../src/lib/categories/budget-in-effect.ts";

// #191: the overall row of budgets_in_effect. Synthetic amounts only.

const KEY = "2026-12-01";
const OVERALL = {
  category_id: null,
  parent_category_id: null,
  category_name: null,
  is_archived: false,
  is_custom: false,
  custom_jpy: null,
  default_jpy: null,
  budget_in_effect_jpy: null,
  budget_source: null,
};
const CATEGORY = { ...OVERALL, category_id: "e1991000-0000-4000-8000-0000000000a1", category_name: "Food", is_custom: true, custom_jpy: "9000", budget_in_effect_jpy: "9000", budget_source: "own" };

test("an inherited overall budget is the default and is not custom", () => {
  const rows = [{ ...OVERALL, default_jpy: "60000", budget_in_effect_jpy: "60000", budget_source: "own" }, CATEGORY];
  assert.deepEqual(parseMonthlyBudgetInEffect(rows, KEY), { periodKey: KEY, limitJpy: "60000", isCustom: false, defaultJpy: "60000" });
});

test("a custom overall budget wins and keeps the default beside it", () => {
  const rows = [{ ...OVERALL, is_custom: true, custom_jpy: "45000", default_jpy: "60000", budget_in_effect_jpy: "45000", budget_source: "own" }];
  assert.deepEqual(parseMonthlyBudgetInEffect(rows, KEY), { periodKey: KEY, limitJpy: "45000", isCustom: true, defaultJpy: "60000" });
});

test("a custom overall budget without a default, and a zero amount, are read as they are", () => {
  const rows = [{ ...OVERALL, is_custom: true, custom_jpy: "0", budget_in_effect_jpy: "0", budget_source: "own" }];
  assert.deepEqual(parseMonthlyBudgetInEffect(rows, KEY), { periodKey: KEY, limitJpy: "0", isCustom: true, defaultJpy: null });
});

test("no overall budget is null, even when categories have budgets", () => {
  assert.equal(parseMonthlyBudgetInEffect([OVERALL, CATEGORY], KEY), null);
});

test("an unreadable answer is undefined, never no budget", () => {
  assert.equal(parseMonthlyBudgetInEffect(null, KEY), undefined);
  assert.equal(parseMonthlyBudgetInEffect([], KEY), undefined);
  assert.equal(parseMonthlyBudgetInEffect([CATEGORY], KEY), undefined);
  assert.equal(parseMonthlyBudgetInEffect([OVERALL, OVERALL], KEY), undefined);
  assert.equal(parseMonthlyBudgetInEffect([{ ...OVERALL, budget_in_effect_jpy: 60000 }], KEY), undefined);
  assert.equal(parseMonthlyBudgetInEffect([{ ...OVERALL, budget_in_effect_jpy: "12.5" }], KEY), undefined);
  assert.equal(parseMonthlyBudgetInEffect([{ ...OVERALL, default_jpy: "-1" }], KEY), undefined);
  assert.equal(parseMonthlyBudgetInEffect([{ ...OVERALL, is_custom: "yes" }], KEY), undefined);
});
