import assert from "node:assert/strict";
import test from "node:test";
import { moveRefusalMessage } from "../src/lib/categories/move-refusal.ts";

const NAMES = { subcategory: "Lunch", target: "Shopping" };

test("a move refused by the parent's budget names the amount needed (decision 26)", () => {
  const message = moveRefusalMessage({ kind: "subcategory_budget", minimumJpy: "30000", subcategoryBudgetsJpy: "28000", parentBudgetJpy: "20000" }, NAMES);
  assert.equal(message, "Moving Lunch under Shopping would leave Shopping’s budget of ¥20,000 below its subcategory budgets of ¥28,000. Set at least ¥30,000, or lower a subcategory first.");
});

test("a move refused by the monthly rule names the overshoot", () => {
  const message = moveRefusalMessage({ kind: "monthly_budget", overByJpy: "2000", monthlyBudgetJpy: "240000", categoryBudgetsJpy: "242000" }, NAMES);
  assert.equal(message, "Moving Lunch would put category budgets at ¥242,000, ¥2,000 over your ¥240,000 monthly budget. Raise the monthly budget to at least ¥242,000, or lower a category budget first.");
});

test("the other move refusals have a plain sentence, and other errors have none", () => {
  assert.equal(moveRefusalMessage({ kind: "move", reason: "same_parent" }, NAMES), "Lunch is already under Shopping.");
  assert.equal(moveRefusalMessage({ kind: "move", reason: "target_archived" }, NAMES), "Shopping is archived, so it cannot take a subcategory.");
  assert.equal(moveRefusalMessage({ kind: "hierarchy", reason: "parent_archived" }, NAMES), null);
});
