import { formatMoney } from "../accounts/money.ts";
import type { StructureFailure } from "./structure.ts";

// The words for a setup that did not go through (#202). A refusal rolls the whole setup back, so nothing was changed. The
// amounts come from the database. "next" is the link shown under the message.
export type SetupFailureView = { message: string; next: "reload" | "categories" | null };

const yen = (amount: string) => formatMoney(amount, "JPY");
const INVALID = "One of the choices is not available. Nothing was changed. Reload the page and review them again.";
export const CATEGORIES_CHANGED: SetupFailureView = {
  message: "Your categories changed after this page opened. Nothing was changed. Reload the page and review them again.",
  next: "reload",
};

export function setupFailureView(failure: StructureFailure): SetupFailureView {
  if (failure.kind === "rejected") return { message: INVALID, next: "reload" };
  if (failure.kind !== "refused") {
    return { message: "Faylo could not confirm the setup. Reload the page to see whether it was applied.", next: "reload" };
  }
  const { refusal } = failure;
  switch (refusal.kind) {
    case "already_set_up":
      return { message: "Your categories are already set up. Nothing was changed.", next: "categories" };
    case "setup_mapping_incomplete":
      return CATEGORIES_CHANGED;
    case "name_taken":
      return { message: "Two subcategories would have the same name under one category. Nothing was changed. Choose another place for one of them.", next: null };
    case "monthly_budget":
      return { message: `In one month, your category budgets add up to ${yen(refusal.categoryBudgetsJpy)}, ${yen(refusal.overByJpy)} over that month’s ${yen(refusal.monthlyBudgetJpy)} monthly budget. Nothing was changed. Raise that monthly budget or lower a category budget, then set up again.`, next: "categories" };
    case "setup_refused":
      switch (refusal.reason) {
        case "default_budgets_exist":
          return { message: "Categories cannot be set up after default budgets have been used. Nothing was changed.", next: "categories" };
        case "archived_category_with_budget_must_merge":
          return { message: "An archived category with budgets cannot keep its own name. Nothing was changed. Reload the page and choose a subcategory for it.", next: "reload" };
        case "parent_has_merged_children":
          return { message: "A category that has subcategories cannot keep its own name. Nothing was changed. Reload the page and choose a subcategory for it.", next: "reload" };
        case "kind_mismatch":
          return { message: INVALID, next: "reload" };
      }
      break;
    case "setup_invalid":
      return { message: INVALID, next: "reload" };
  }
  return { message: "The setup was refused. Nothing was changed. Reload the page and try again.", next: "reload" };
}
