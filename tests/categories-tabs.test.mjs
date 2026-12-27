import assert from "node:assert/strict";
import test from "node:test";
import { CATEGORY_TABS, categoryTabQuery, nextCategoryTab, parseCategoryTab } from "../src/lib/categories/tabs.ts";

// #144: the Categories tabs (Expenses and Income). The selected tab lives in the URL (?tab=income); Expenses is the
// default and leaves the URL unchanged.

test("the tabs are Expenses then Income", () => {
  assert.deepEqual([...CATEGORY_TABS], ["expense", "income"]);
});

test("any tab value other than income reads as Expenses", () => {
  assert.equal(parseCategoryTab(undefined), "expense");
  assert.equal(parseCategoryTab(""), "expense");
  assert.equal(parseCategoryTab("expense"), "expense");
  assert.equal(parseCategoryTab("income"), "income");
  assert.equal(parseCategoryTab("Income"), "expense");
  assert.equal(parseCategoryTab("bogus"), "expense");
});

test("the URL names only the income tab", () => {
  assert.equal(categoryTabQuery("expense"), null);
  assert.equal(categoryTabQuery("income"), "income");
});

test("arrow keys move between the two tabs, wrapping at the ends; Home and End jump", () => {
  assert.equal(nextCategoryTab("expense", "ArrowRight"), "income");
  assert.equal(nextCategoryTab("income", "ArrowRight"), "expense");
  assert.equal(nextCategoryTab("expense", "ArrowLeft"), "income");
  assert.equal(nextCategoryTab("income", "ArrowLeft"), "expense");
  assert.equal(nextCategoryTab("income", "Home"), "expense");
  assert.equal(nextCategoryTab("expense", "End"), "income");
});

test("other keys do not move the selection", () => {
  assert.equal(nextCategoryTab("expense", "Enter"), null);
  assert.equal(nextCategoryTab("income", "Tab"), null);
  assert.equal(nextCategoryTab("expense", "ArrowDown"), null);
});
