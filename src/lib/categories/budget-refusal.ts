import { formatMoney } from "../accounts/money.ts";

// The two refusals of the monthly budget rule (#145). The database raises them (see the migration that adds
// monthly_budgets) with SQLSTATE 23514, the message names the refusal and the detail is JSON with the amounts.
// This module reads those and writes the texts the owner sees. Nothing here decides the rule.

export const MONTHLY_BELOW_CATEGORIES = "monthly_budget_below_category_budgets";
export const CATEGORIES_EXCEED_MONTHLY = "category_budgets_exceed_monthly_budget";

export type BudgetRefusal =
  | { kind: "monthly_below_categories"; minimumJpy: string }
  | { kind: "categories_exceed_monthly"; overByJpy: string; monthlyBudgetJpy: string; categoryBudgetsJpy: string };

export type BudgetRefusalText = { message: string; actionLabel: string | null };

type DatabaseError = { code?: unknown; message?: unknown; details?: unknown };

function wholeYen(value: unknown): string | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? String(value) : null;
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
    const minimumJpy = wholeYen(fields.minimum_jpy);
    return minimumJpy === null ? null : { kind: "monthly_below_categories", minimumJpy };
  }
  if (error.message === CATEGORIES_EXCEED_MONTHLY) {
    const overByJpy = wholeYen(fields.over_by_jpy);
    const monthlyBudgetJpy = wholeYen(fields.monthly_budget_jpy);
    const categoryBudgetsJpy = wholeYen(fields.category_budgets_jpy);
    if (overByJpy === null || monthlyBudgetJpy === null || categoryBudgetsJpy === null) return null;
    return { kind: "categories_exceed_monthly", overByJpy, monthlyBudgetJpy, categoryBudgetsJpy };
  }
  return null;
}

function yen(amount: string): string {
  return formatMoney(amount, "JPY");
}

export function budgetRefusalText(refusal: BudgetRefusal): BudgetRefusalText {
  if (refusal.kind === "monthly_below_categories") {
    return { message: `At least ${yen(refusal.minimumJpy)}, the sum of this period's category budgets.`, actionLabel: null };
  }
  return {
    message: `This puts category budgets ${yen(refusal.overByJpy)} over your ${yen(refusal.monthlyBudgetJpy)} monthly budget.`,
    actionLabel: "Raise the monthly budget first.",
  };
}

// The drawer that sets the monthly budget for a period (#145), as a link the refusal message carries.
export function monthlyBudgetHref(periodKey: string): string {
  return `/categories?month=${periodKey.slice(0, 7)}&selected=monthly`;
}
