import { formatMoney } from "../accounts/money.ts";
import type { StructureRefusal } from "./structure.ts";
import { possessive } from "./possessive.ts";

// The words for a refused move of a subcategory (#200, decision 26 of #194: the refusal names the amount needed). The database
// decides; these texts only carry the amounts it sent. Anything that is not a move refusal returns null.
export type MoveRefusalNames = { subcategory: string; target: string };

const yen = (amount: string) => formatMoney(amount, "JPY");

export function moveRefusalMessage(refusal: StructureRefusal, names: MoveRefusalNames): string | null {
  // The same sentence pattern as the two budget refusals (budget-refusal.ts): the amounts from the database, then the next step.
  if (refusal.kind === "subcategory_budget") {
    return `Moving ${names.subcategory} under ${names.target} would leave ${possessive(names.target)} budget of ${yen(refusal.parentBudgetJpy)} below its subcategory budgets of ${yen(refusal.subcategoryBudgetsJpy)}. Set at least ${yen(refusal.minimumJpy)}, or lower a subcategory first.`;
  }
  if (refusal.kind === "monthly_budget") {
    return `Moving ${names.subcategory} would put category budgets at ${yen(refusal.categoryBudgetsJpy)}, ${yen(refusal.overByJpy)} over your ${yen(refusal.monthlyBudgetJpy)} monthly budget. Raise the monthly budget to at least ${yen(refusal.categoryBudgetsJpy)}, or lower a category budget first.`;
  }
  if (refusal.kind === "name_taken") {
    return `${names.target} already has a subcategory called ${names.subcategory}. Rename one of them first.`;
  }
  if (refusal.kind !== "move") return null;
  switch (refusal.reason) {
    case "same_parent": return `${names.subcategory} is already under ${names.target}.`;
    case "target_archived": return `${names.target} is archived, so it cannot take a subcategory.`;
    case "kind_mismatch": return "A subcategory can only move under a category of the same type.";
    case "parent_has_transactions": return `${names.target} has transactions of its own, so it cannot take subcategories.`;
    case "target_is_subcategory": return "Choose a top-level category to move into.";
    case "not_a_subcategory": return "Only a subcategory can be moved.";
  }
}
