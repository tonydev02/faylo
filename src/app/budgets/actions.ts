"use server";

import { revalidatePath } from "next/cache";
import { requireOwner } from "@/lib/auth/server";
import { budgetRefusalText, monthlyBudgetHref, type BudgetRefusal, type BudgetRefusalNames } from "@/lib/categories/budget-refusal";
import { getCategoryWithParent } from "@/lib/categories/structure-repository";
import { listReportingPeriods, removeCategoryBudget, removeMonthlyBudget, saveCategoryBudget, saveMonthlyBudget } from "@/lib/dashboard/repository";
import type { BudgetActionState } from "@/lib/dashboard/validation";
import { isBudgetablePeriodKey, parseBudgetFormInput, parseBudgetRemovalInput } from "@/lib/dashboard/validation";

function failure(message: string, field?: "limitJpy"): BudgetActionState {
  return field ? { kind: "error", message, field } : { kind: "error", message };
}

// A refused save (#145, #200): the database's own amounts in the approved wording, with the follow-up link the refusal names.
// The names come from the owner's categories, read here; the refusal itself only carries amounts.
async function refusal(ownerId: string, value: BudgetRefusal, categoryId: string, monthStart: string): Promise<BudgetActionState> {
  const category = await getCategoryWithParent(ownerId, categoryId);
  const names: BudgetRefusalNames = {
    categoryName: category?.name ?? "This category",
    parentName: category?.parentName ?? undefined,
    parentId: category?.parentId ?? undefined,
  };
  const text = budgetRefusalText(value, names);
  const monthParam = monthStart.slice(0, 7);
  const href = !text.action ? null
    : text.action.target === "monthly" ? monthlyBudgetHref(monthStart)
      : text.action.target === "subcategories" ? `/categories?month=${monthParam}&tab=expense&open=${categoryId}`
        : `/categories?month=${monthParam}&tab=expense&selected=${names.parentId ?? categoryId}&open=${names.parentId ?? categoryId}`;
  return {
    kind: "error",
    message: text.message,
    field: "limitJpy",
    action: text.action && href ? { href, label: text.action.label } : undefined,
  };
}

export async function saveCategoryBudgetAction(
  previousState: BudgetActionState,
  formData: FormData,
): Promise<BudgetActionState> {
  void previousState;
  const owner = await requireOwner();
  const intent = formData.get("intent");
  const monthStart = formData.get("monthStart");
  // The current period comes from the database, so a start day other than 1 is honoured (#103).
  const periods = await listReportingPeriods(owner.id, 1);
  const currentPeriodKey = periods.ok ? periods.value[0]?.periodKey ?? null : null;
  if (currentPeriodKey === null) return failure("Budgets are unavailable right now.");
  if (typeof monthStart !== "string" || !isBudgetablePeriodKey(monthStart, currentPeriodKey)) {
    return failure("Budgets are available for the current or a past reporting period.");
  }

  if (intent === "remove") {
    const parsed = parseBudgetRemovalInput({ categoryId: formData.get("categoryId"), monthStart });
    if (!parsed.ok) return failure("Choose a valid expense category and reporting period.");
    const result = await removeCategoryBudget(owner.id, parsed.categoryId, parsed.monthStart);
    if (!result.ok) return failure("The budget could not be removed. Reload and try again.");
    revalidatePath("/");
    revalidatePath("/categories");
    return { kind: "success", message: "Budget removed." };
  }

  if (intent !== "save") return failure("Choose a budget action.");
  const parsed = parseBudgetFormInput({
    categoryId: formData.get("categoryId"),
    monthStart,
    limitJpy: formData.get("limitJpy"),
  });
  if (!parsed.ok) {
    return parsed.field === "limitJpy"
      ? failure("Enter a non-negative whole-yen budget.", "limitJpy")
      : failure("Choose a valid expense category and reporting period.");
  }
  const result = await saveCategoryBudget(owner.id, parsed.categoryId, parsed.monthStart, parsed.limitJpy);
  if (!result.ok) {
    if (result.kind === "refused") return refusal(owner.id, result.refusal, parsed.categoryId, parsed.monthStart);
    return failure(result.field === "categoryId"
      ? "Choose an active expense category."
      : "The budget could not be saved. Reload and try again.");
  }
  revalidatePath("/");
  revalidatePath("/categories");
  return { kind: "success", message: "Budget saved." };
}

// The overall monthly budget of one period (#145). The same period rule as the category budgets.
export async function saveMonthlyBudgetAction(
  previousState: BudgetActionState,
  formData: FormData,
): Promise<BudgetActionState> {
  void previousState;
  const owner = await requireOwner();
  const intent = formData.get("intent");
  const monthStart = formData.get("monthStart");
  const periods = await listReportingPeriods(owner.id, 1);
  const currentPeriodKey = periods.ok ? periods.value[0]?.periodKey ?? null : null;
  if (currentPeriodKey === null) return failure("Budgets are unavailable right now.");
  if (typeof monthStart !== "string" || !isBudgetablePeriodKey(monthStart, currentPeriodKey)) {
    return failure("Budgets are available for the current or a past reporting period.");
  }

  if (intent === "remove") {
    const result = await removeMonthlyBudget(owner.id, monthStart);
    if (!result.ok) return failure("The monthly budget could not be removed. Reload and try again.");
    revalidatePath("/");
    revalidatePath("/categories");
    return { kind: "success", message: "Monthly budget removed." };
  }

  if (intent !== "save") return failure("Choose a budget action.");
  const limitJpy = formData.get("limitJpy");
  if (typeof limitJpy !== "string" || !/^(0|[1-9][0-9]*)$/.test(limitJpy)) return failure("Enter a non-negative whole-yen monthly budget.", "limitJpy");
  const result = await saveMonthlyBudget(owner.id, monthStart, limitJpy);
  if (!result.ok) {
    if (result.kind === "refused") return refusal(owner.id, result.refusal, "", monthStart);
    if (result.field === "limitJpy") return failure("Enter a non-negative whole-yen monthly budget.", "limitJpy");
    return failure("The monthly budget could not be saved. Reload and try again.");
  }
  revalidatePath("/");
  revalidatePath("/categories");
  return { kind: "success", message: "Monthly budget saved." };
}
