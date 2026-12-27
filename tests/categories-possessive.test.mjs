import assert from "node:assert/strict";
import test from "node:test";
import { possessive } from "../src/lib/categories/possessive.ts";
import { budgetRefusalText } from "../src/lib/categories/budget-refusal.ts";
import { moveRefusalMessage } from "../src/lib/categories/move-refusal.ts";

// #200 W10: the approved refusal wording writes the possessive of a parent's name. A name ending in s takes the bare
// apostrophe ("Food & Drinks’"); the others take ’s ("Transport’s").

test("a name ending in s takes the bare apostrophe, any other name takes ’s", () => {
  assert.equal(possessive("Transport"), "Transport’s");
  assert.equal(possessive("Food & Drinks"), "Food & Drinks’");
  assert.equal(possessive("Housing"), "Housing’s");
  assert.equal(possessive("The parent"), "The parent’s");
});

test("the subcategory-over-parent refusal reads correctly for a name that does not end in s", () => {
  const refusal = {
    kind: "subcategory_over_parent",
    parentBudgetJpy: "50000",
    otherSubcategoryBudgetsJpy: "40000",
    subcategoryBudgetJpy: "12000",
    overByJpy: "2000",
  };
  assert.equal(
    budgetRefusalText(refusal, { categoryName: "Lunch", parentName: "Transport", parentId: "p" }).message,
    "Transport’s subcategory budgets would add up to ¥52,000, more than its ¥50,000 budget. Lower another subcategory by ¥2,000, or raise Transport’s budget to ¥52,000 first.",
  );
  assert.equal(
    budgetRefusalText(refusal, { categoryName: "Lunch" }).message,
    "The parent’s subcategory budgets would add up to ¥52,000, more than its ¥50,000 budget. Lower another subcategory by ¥2,000, or raise The parent’s budget to ¥52,000 first.",
  );
});

test("the move refusal reads correctly for a name that does not end in s", () => {
  assert.equal(
    moveRefusalMessage(
      { kind: "subcategory_budget", minimumJpy: "15000", subcategoryBudgetsJpy: "15000", parentBudgetJpy: "6000" },
      { subcategory: "Lunch", target: "Transport" },
    ),
    "Moving Lunch under Transport would leave Transport’s budget of ¥6,000 below its subcategory budgets of ¥15,000. Set at least ¥15,000, or lower a subcategory first.",
  );
  assert.equal(
    moveRefusalMessage(
      { kind: "subcategory_budget", minimumJpy: "15000", subcategoryBudgetsJpy: "15000", parentBudgetJpy: "6000" },
      { subcategory: "Lunch", target: "Food & Drinks" },
    ),
    "Moving Lunch under Food & Drinks would leave Food & Drinks’ budget of ¥6,000 below its subcategory budgets of ¥15,000. Set at least ¥15,000, or lower a subcategory first.",
  );
});
