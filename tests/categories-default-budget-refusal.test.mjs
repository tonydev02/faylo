import assert from "node:assert/strict";
import test from "node:test";
import { blockedDefaultText, copyRefusalText } from "../src/lib/categories/default-budget-refusal.ts";

// #193: the refusals of the Default budgets page. Every text is written out from the approved list (K1 to K6, A1, A2).
const CURRENT = "2026-12-01";
const LATER = "2027-01-01";
const FOOD = "00000000-0000-4000-8000-000000000001";
const DINNER = "00000000-0000-4000-8000-000000000003";
const GYM = "00000000-0000-4000-8000-000000000004";

const categoriesExceed = (monthly, categories) => ({ kind: "categories_exceed_monthly", overByJpy: "0", monthlyBudgetJpy: monthly, categoryBudgetsJpy: categories });
const parentBelow = (subcategories, parent) => ({ kind: "parent_below_subcategories", minimumJpy: subcategories, subcategoryBudgetsJpy: subcategories, parentBudgetJpy: parent });
const blocked = (periodKey, breach, categoryId = null) => ({ kind: "blocked_by_period", periodKey, breach, categoryId });
const monthly = (amountJpy) => ({ target: "monthly", amountJpy });
const categoryChange = (categoryId, parentId, amountJpy) => ({ target: "category", categoryId, parentId, amountJpy });
const MONTH_LINK = (periodKey, target) => ({ label: `Open ${periodKey === CURRENT ? "December 2026" : "January 2027"}`, target });

test("K1: the typed overall amount is too low for the current month, with a link; a later month has no link", () => {
  const breach = categoriesExceed("3000", "4000");
  const now = blockedDefaultText(blocked(CURRENT, breach), monthly("3000"), "", CURRENT);
  assert.equal(now.message, "December 2026 has ¥4,000 in category budgets, more than this ¥3,000 monthly budget. Set at least ¥4,000, or lower a category budget in December first.");
  assert.deepEqual(now.link, MONTH_LINK(CURRENT, "list"));
  const later = blockedDefaultText(blocked(LATER, breach), monthly("3000"), "", CURRENT);
  assert.equal(later.message, "January 2027 has ¥4,000 in category budgets, more than this ¥3,000 monthly budget. Set at least ¥4,000, or lower a category budget in January first.");
  assert.deepEqual(later.link, MONTH_LINK(LATER, "list"));
});

test("K2: a category default pushes the current month over its monthly budget", () => {
  const breach = categoriesExceed("10000", "11000");
  const now = blockedDefaultText(blocked(CURRENT, breach), categoryChange(GYM, null, "5000"), "", CURRENT);
  assert.equal(now.message, "December 2026 has a monthly budget of ¥10,000, lower than these category budgets (¥11,000). Raise December’s budget first.");
  assert.deepEqual(now.link, MONTH_LINK(CURRENT, "monthly"));
  const later = blockedDefaultText(blocked(LATER, breach), categoryChange(GYM, null, "5000"), "", CURRENT);
  assert.equal(later.message, "January 2027 has a monthly budget of ¥10,000, lower than these category budgets (¥11,000). Enter a lower amount, or raise January’s budget first.");
  assert.deepEqual(later.link, MONTH_LINK(LATER, "monthly"));
});

test("K3: the month already breaks the overall rule, for a changed overall amount and for a removal", () => {
  const breach = categoriesExceed("1000", "5000");
  const edit = blockedDefaultText(blocked(CURRENT, breach), monthly("100000"), "", CURRENT);
  assert.equal(edit.message, "December 2026 has a monthly budget of ¥1,000, lower than its category budgets (¥5,000). No default can change until this is fixed. Raise December’s budget first.");
  assert.deepEqual(edit.link, MONTH_LINK(CURRENT, "monthly"));
  const removal = blockedDefaultText(blocked(CURRENT, breach), categoryChange(GYM, null, null), "", CURRENT);
  assert.equal(removal.message, edit.message);
  const later = blockedDefaultText(blocked(LATER, breach), monthly("100000"), "", CURRENT);
  assert.equal(later.message, "January 2027 has a monthly budget of ¥1,000, lower than its category budgets (¥5,000). No default can change until this is fixed. Raise January’s budget first.");
  assert.deepEqual(later.link, MONTH_LINK(LATER, "monthly"));
});

test("K4: the typed parent amount is too low for the month, and its link opens the parent's subcategories", () => {
  const breach = parentBelow("5000", "4000");
  const now = blockedDefaultText(blocked(CURRENT, breach, FOOD), categoryChange(FOOD, null, "4000"), "Food & Drinks", CURRENT);
  assert.equal(now.message, "December 2026 has ¥5,000 in Food & Drinks’ subcategory budgets, more than its ¥4,000 budget. Set at least ¥5,000, or lower a subcategory in December first.");
  assert.deepEqual(now.link, MONTH_LINK(CURRENT, "subcategories"));
  const later = blockedDefaultText(blocked(LATER, breach, FOOD), categoryChange(FOOD, null, "4000"), "Food & Drinks", CURRENT);
  assert.equal(later.message, "January 2027 has ¥5,000 in Food & Drinks’ subcategory budgets, more than its ¥4,000 budget. Set at least ¥5,000, or lower a subcategory in January first.");
  assert.deepEqual(later.link, MONTH_LINK(LATER, "subcategories"));
});

test("K5: a subcategory default pushes its parent over, and the link opens the parent", () => {
  const breach = parentBelow("6000", "5000");
  const now = blockedDefaultText(blocked(CURRENT, breach, FOOD), categoryChange(DINNER, FOOD, "3000"), "Food & Drinks", CURRENT);
  assert.equal(now.message, "In December 2026, Food & Drinks’ subcategory budgets would add up to ¥6,000, more than its ¥5,000 budget. Raise Food & Drinks’ budget in December first.");
  assert.deepEqual(now.link, MONTH_LINK(CURRENT, "parent"));
  const later = blockedDefaultText(blocked(LATER, breach, FOOD), categoryChange(DINNER, FOOD, "3000"), "Food & Drinks", CURRENT);
  assert.equal(later.message, "In January 2027, Food & Drinks’ subcategory budgets would add up to ¥6,000, more than its ¥5,000 budget. Enter a lower amount, or raise Food & Drinks’ budget in January first.");
  assert.deepEqual(later.link, MONTH_LINK(LATER, "parent"));
});

test("K6: the month already breaks a parent rule, for an unrelated category, the overall budget, a removal and a different typed parent amount", () => {
  const breach = parentBelow("6000", "5000");
  const text = "In December 2026, Food & Drinks’ subcategory budgets add up to ¥6,000, more than its ¥5,000 budget. No default can change until this is fixed. Raise Food & Drinks’ budget in December first.";
  assert.equal(blockedDefaultText(blocked(CURRENT, breach, FOOD), categoryChange(GYM, null, "100"), "Food & Drinks", CURRENT).message, text);
  assert.equal(blockedDefaultText(blocked(CURRENT, breach, FOOD), monthly("100"), "Food & Drinks", CURRENT).message, text);
  assert.equal(blockedDefaultText(blocked(CURRENT, breach, FOOD), categoryChange(FOOD, null, null), "Food & Drinks", CURRENT).message, text);
  assert.equal(blockedDefaultText(blocked(CURRENT, breach, FOOD), categoryChange(FOOD, null, "4500"), "Food & Drinks", CURRENT).message, text);
  const later = blockedDefaultText(blocked(LATER, breach, FOOD), monthly("100"), "Food & Drinks", CURRENT);
  assert.equal(later.message, "In January 2027, Food & Drinks’ subcategory budgets add up to ¥6,000, more than its ¥5,000 budget. No default can change until this is fixed. Raise Food & Drinks’ budget in January first.");
  assert.deepEqual(later.link, MONTH_LINK(LATER, "parent"));
});

test("copying the month: a current month reads K3 and K6; a later month reads K2 and K5 with Set each value below instead", () => {
  const overall = categoriesExceed("1000", "5000");
  const copyNow = blockedDefaultText(blocked(CURRENT, overall), { target: "month" }, "", CURRENT);
  assert.equal(copyNow.message, "December 2026 has a monthly budget of ¥1,000, lower than its category budgets (¥5,000). No default can change until this is fixed. Raise December’s budget first.");
  assert.deepEqual(copyNow.link, MONTH_LINK(CURRENT, "monthly"));
  const parent = parentBelow("6000", "5000");
  const parentNow = blockedDefaultText(blocked(CURRENT, parent, FOOD), { target: "month" }, "Food & Drinks", CURRENT);
  assert.equal(parentNow.message, "In December 2026, Food & Drinks’ subcategory budgets add up to ¥6,000, more than its ¥5,000 budget. No default can change until this is fixed. Raise Food & Drinks’ budget in December first.");
  const laterOverall = blockedDefaultText(blocked(LATER, categoriesExceed("1000", "5000")), { target: "month" }, "", CURRENT);
  assert.equal(laterOverall.message, "January 2027 has a monthly budget of ¥1,000, lower than these category budgets (¥5,000). Set each value below instead, or raise January’s budget first.");
  assert.deepEqual(laterOverall.link, MONTH_LINK(LATER, "monthly"));
  const laterParent = blockedDefaultText(blocked(LATER, parentBelow("6000", "5000"), FOOD), { target: "month" }, "Food & Drinks", CURRENT);
  assert.equal(laterParent.message, "In January 2027, Food & Drinks’ subcategory budgets would add up to ¥6,000, more than its ¥5,000 budget. Set each value below instead, or raise Food & Drinks’ budget in January first.");
  assert.deepEqual(laterParent.link, MONTH_LINK(LATER, "parent"));
});

test("A1 and A2: a copy refused by the rules on the defaults alone names the month and links to it", () => {
  const a1 = copyRefusalText({ kind: "categories_exceed_monthly", overByJpy: "4000", monthlyBudgetJpy: "1000", categoryBudgetsJpy: "5000" }, CURRENT);
  assert.equal(a1.message, "December’s category budgets (¥5,000) are more than its ¥1,000 monthly budget. Raise December’s budget first.");
  assert.deepEqual(a1.link, { label: "Open December 2026", target: "monthly" });
  const a2 = copyRefusalText({ kind: "parent_below_subcategories", minimumJpy: "6000", subcategoryBudgetsJpy: "6000", parentBudgetJpy: "5000" }, CURRENT);
  assert.equal(a2.message, "One category in December has ¥6,000 in subcategory budgets, more than its ¥5,000 budget. Fix it in December first.");
  assert.deepEqual(a2.link, { label: "Open December 2026", target: "list" });
});

test("a month more than 12 ahead has no link, and keeps the wording it had before the later months opened (#231)", () => {
  const far = blockedDefaultText(blocked("2028-01-01", categoriesExceed("3000", "4000")), monthly("3000"), "", CURRENT);
  assert.equal(far.message, "January 2028 has ¥4,000 in category budgets, more than this ¥3,000 monthly budget. Set at least ¥4,000.");
  assert.equal(far.link, null);
  const farMonthly = blockedDefaultText(blocked("2028-01-01", categoriesExceed("10000", "11000")), categoryChange(GYM, null, "5000"), "", CURRENT);
  assert.equal(farMonthly.message, "January 2028 has a monthly budget of ¥10,000, lower than these category budgets (¥11,000). Enter a lower amount, or raise January’s budget once January starts.");
  assert.equal(farMonthly.link, null);
});
