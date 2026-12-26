import { formatMoney } from "../accounts/money.ts";
import { possessive } from "./possessive.ts";

// The refusals of the budget rules: the monthly rule (#145) and the two-layer subcategory rule (#198, #200). The database
// raises them with SQLSTATE 23514, the message names the refusal and the detail is JSON with the amounts. This module reads
// those and writes the texts the owner sees, with the amounts from the database. Nothing here decides a rule.

export const MONTHLY_BELOW_CATEGORIES = "monthly_budget_below_category_budgets";
export const CATEGORIES_EXCEED_MONTHLY = "category_budgets_exceed_monthly_budget";
// A parent's own budget below its subcategories' budgets, and a subcategory budget that takes the sum over its parent's.
export const PARENT_BELOW_SUBCATEGORIES = "parent_budget_below_subcategory_budgets";
export const SUBCATEGORY_OVER_PARENT = "subcategory_budget_exceeds_parent_budget";

export type BudgetRefusal =
  | { kind: "monthly_below_categories"; minimumJpy: string }
  | { kind: "categories_exceed_monthly"; overByJpy: string; monthlyBudgetJpy: string; categoryBudgetsJpy: string }
  | { kind: "parent_below_subcategories"; minimumJpy: string; subcategoryBudgetsJpy: string; parentBudgetJpy: string }
  | { kind: "subcategory_over_parent"; parentBudgetJpy: string; otherSubcategoryBudgetsJpy: string; subcategoryBudgetJpy: string; overByJpy: string };

// The names a refusal's texts need: the category the owner is editing, and for a subcategory its parent.
export type BudgetRefusalNames = { categoryName: string; parentName?: string; parentId?: string };

export type BudgetRefusalText = {
  message: string;
  // The follow-up link. "monthly" opens the monthly budget drawer; "subcategories" lists the parent's subcategories;
  // "parent" opens the parent's drawer.
  action: { label: string; target: "monthly" | "subcategories" | "parent" } | null;
};

type DatabaseError = { code?: unknown; message?: unknown; details?: unknown };

function wholeYen(value: unknown): string | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? String(value) : null;
}

// The database sends whole yen as a JSON number; a text value of whole yen is read the same way.
function wholeYenText(value: unknown): string | null {
  if (typeof value === "string" && /^\d+$/.test(value)) return value;
  return wholeYen(value);
}

export function parseBudgetRefusal(error: DatabaseError): BudgetRefusal | null {
  if (error.code !== "23514" || typeof error.message !== "string" || typeof error.details !== "string") return null;
  let detail: unknown;
  try {
    detail = JSON.parse(error.details);
  } catch {
    return null;
  }
  if (typeof detail !== "object" || detail === null || Array.isArray(detail)) return null;
  const fields = detail as Record<string, unknown>;
  if (error.message === MONTHLY_BELOW_CATEGORIES) {
    const minimumJpy = wholeYenText(fields.minimum_jpy);
    return minimumJpy === null ? null : { kind: "monthly_below_categories", minimumJpy };
  }
  if (error.message === CATEGORIES_EXCEED_MONTHLY) {
    const overByJpy = wholeYenText(fields.over_by_jpy);
    const monthlyBudgetJpy = wholeYenText(fields.monthly_budget_jpy);
    const categoryBudgetsJpy = wholeYenText(fields.category_budgets_jpy);
    if (overByJpy === null || monthlyBudgetJpy === null || categoryBudgetsJpy === null) return null;
    return { kind: "categories_exceed_monthly", overByJpy, monthlyBudgetJpy, categoryBudgetsJpy };
  }
  if (error.message === PARENT_BELOW_SUBCATEGORIES) {
    const minimumJpy = wholeYenText(fields.minimum_jpy);
    const subcategoryBudgetsJpy = wholeYenText(fields.subcategory_budgets_jpy);
    const parentBudgetJpy = wholeYenText(fields.parent_budget_jpy);
    if (minimumJpy === null || subcategoryBudgetsJpy === null || parentBudgetJpy === null) return null;
    return { kind: "parent_below_subcategories", minimumJpy, subcategoryBudgetsJpy, parentBudgetJpy };
  }
  if (error.message === SUBCATEGORY_OVER_PARENT) {
    const parentBudgetJpy = wholeYenText(fields.parent_budget_jpy);
    const otherSubcategoryBudgetsJpy = wholeYenText(fields.other_subcategory_budgets_jpy);
    const subcategoryBudgetJpy = wholeYenText(fields.subcategory_budget_jpy);
    const overByJpy = wholeYenText(fields.over_by_jpy);
    if (parentBudgetJpy === null || otherSubcategoryBudgetsJpy === null || subcategoryBudgetJpy === null || overByJpy === null) return null;
    return { kind: "subcategory_over_parent", parentBudgetJpy, otherSubcategoryBudgetsJpy, subcategoryBudgetJpy, overByJpy };
  }
  return null;
}

function yen(amount: string): string {
  return formatMoney(amount, "JPY");
}

// The texts the approved mockup shows (edit-parent-budget error and error-sub-over-parent), with the database's numbers.
export function budgetRefusalText(refusal: BudgetRefusal, names: BudgetRefusalNames): BudgetRefusalText {
  if (refusal.kind === "monthly_below_categories") {
    return { message: `At least ${yen(refusal.minimumJpy)}, the sum of this period's category budgets.`, action: null };
  }
  if (refusal.kind === "categories_exceed_monthly") {
    return {
      message: `This puts category budgets ${yen(refusal.overByJpy)} over your ${yen(refusal.monthlyBudgetJpy)} monthly budget.`,
      action: { label: "Raise the monthly budget first.", target: "monthly" },
    };
  }
  if (refusal.kind === "parent_below_subcategories") {
    return {
      message: `${names.categoryName} has ${yen(refusal.subcategoryBudgetsJpy)} in subcategory budgets. Set at least ${yen(refusal.minimumJpy)}, or lower a subcategory first.`,
      action: { label: "Review subcategory budgets", target: "subcategories" },
    };
  }
  const parent = names.parentName ?? "The parent";
  const parentPossessive = possessive(parent);
  const total = (BigInt(refusal.otherSubcategoryBudgetsJpy) + BigInt(refusal.subcategoryBudgetJpy)).toString();
  return {
    message: `${parentPossessive} subcategory budgets would add up to ${yen(total)}, more than its ${yen(refusal.parentBudgetJpy)} budget. Lower another subcategory by ${yen(refusal.overByJpy)}, or raise ${parentPossessive} budget to ${yen(total)} first.`,
    action: { label: `Open ${parent}`, target: "parent" },
  };
}

// The drawer that sets the monthly budget for a period (#145), as a link the refusal message carries.
export function monthlyBudgetHref(periodKey: string): string {
  return `/categories?month=${periodKey.slice(0, 7)}&selected=monthly`;
}
