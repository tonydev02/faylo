"use server";

import { revalidatePath } from "next/cache";
import { requireOwner } from "@/lib/auth/server";
import { budgetRefusalText, monthlyBudgetHref, type BudgetRefusal, type BudgetRefusalNames, type RefusalContext } from "@/lib/categories/budget-refusal";
import { getCategoryWithParent, isCategorySetUp } from "@/lib/categories/structure-repository";
import { listReportingPeriods, removeCategoryBudget, removeMonthlyBudget, saveBudgetThisAndLater, saveCategoryBudget, saveMonthlyBudget } from "@/lib/dashboard/repository";
import type { BudgetActionState } from "@/lib/dashboard/validation";
import { isBudgetablePeriodKey, isWholeYenTooLarge, parseApplyTo, parseBudgetFormInput, parseBudgetRemovalInput } from "@/lib/dashboard/validation";
import { AMOUNT_TOO_LARGE } from "@/lib/validation-limits";

function failure(message: string, field?: "limitJpy"): BudgetActionState {
  return field ? { kind: "error", message, field } : { kind: "error", message };
}

// A refused save or removal (#145, #200, #192): the database's own amounts in the approved wording, with the follow-up link
// the refusal names. The names come from the owner's categories, read here; the refusal itself only carries amounts.
// categoryId is "" for the overall budget. A blocked month's link opens that month (action.periodKey).
async function refusal(
  ownerId: string,
  value: BudgetRefusal,
  categoryId: string,
  monthStart: string,
  currentPeriodKey: string,
  cause?: "reset",
): Promise<BudgetActionState> {
  const category = categoryId === "" ? null : await getCategoryWithParent(ownerId, categoryId);
  let names: BudgetRefusalNames = {
    categoryName: category?.name ?? "This category",
    parentName: category?.parentName ?? undefined,
    parentId: category?.parentId ?? undefined,
  };
  // A blocked month's parent rule names the parent the breach is in, which a default change can make another parent.
  if (value.kind === "blocked_by_period" && value.categoryId !== null) {
    const breachParent = value.categoryId === categoryId ? category : await getCategoryWithParent(ownerId, value.categoryId);
    names = { ...names, parentName: breachParent?.name ?? undefined, parentId: value.categoryId };
  }
  const context: RefusalContext = {
    cause,
    editing: categoryId === "" ? { target: "monthly" } : { target: "category", categoryId },
    currentPeriodKey,
  };
  const text = budgetRefusalText(value, names, context);
  const periodKey = text.action?.periodKey ?? monthStart;
  const monthParam = periodKey.slice(0, 7);
  const parentId = names.parentId ?? categoryId;
  const href = !text.action ? null
    : text.action.target === "monthly" ? monthlyBudgetHref(periodKey)
      : text.action.target === "list" ? `/categories?month=${monthParam}&tab=expense`
        : text.action.target === "subcategories" ? `/categories?month=${monthParam}&tab=expense&open=${categoryId}`
          : `/categories?month=${monthParam}&tab=expense&selected=${parentId}&open=${parentId}`;
  return {
    kind: "error",
    message: text.message,
    field: "limitJpy",
    action: text.action && href ? { href, label: text.action.label } : undefined,
  };
}

// The owner's current period key, from the database. Null when the periods cannot be read.
async function currentPeriod(ownerId: string): Promise<string | null> {
  const periods = await listReportingPeriods(ownerId, 1);
  return periods.ok ? periods.value[0]?.periodKey ?? null : null;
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
  const currentPeriodKey = await currentPeriod(owner.id);
  if (currentPeriodKey === null) return failure("Budgets are unavailable right now.");
  if (typeof monthStart !== "string" || !isBudgetablePeriodKey(monthStart, currentPeriodKey)) {
    return failure("Budgets are available up to 12 months ahead.");
  }

  if (intent === "remove" || intent === "reset") {
    const parsed = parseBudgetRemovalInput({ categoryId: formData.get("categoryId"), monthStart });
    if (!parsed.ok) return failure("Choose a valid expense category and reporting period.");
    const result = await removeCategoryBudget(owner.id, parsed.categoryId, parsed.monthStart);
    if (!result.ok) {
      if (result.kind === "refused") return refusal(owner.id, result.refusal, parsed.categoryId, parsed.monthStart, currentPeriodKey, "reset");
      return failure(intent === "reset" ? "The budget could not be reset. Reload and try again." : "The budget could not be removed. Reload and try again.");
    }
    revalidatePath("/");
    revalidatePath("/categories");
    return { kind: "success", message: intent === "reset" ? "This month now uses the default." : "Budget removed." };
  }

  if (intent !== "save") return failure("Choose a budget action.");
  if (isWholeYenTooLarge(formData.get("limitJpy"))) return failure(AMOUNT_TOO_LARGE, "limitJpy");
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
  const applyTo = parseApplyTo(formData.get("applyTo"));
  if (applyTo === null) return failure("Choose what the budget applies to.");
  if (applyTo === "later") {
    if (parsed.monthStart !== currentPeriodKey) return failure("Another month can only be changed for that month.");
    // A category default blocks the one-time setup (#202), so a failed read is never "set up".
    const setUp = await isCategorySetUp(owner.id);
    if (setUp === null) return failure("Budgets are unavailable right now.");
    if (!setUp) return failure("Defaults for categories are available once your categories are set up.");
    const later = await saveBudgetThisAndLater(owner.id, parsed.categoryId, parsed.limitJpy);
    if (!later.ok) {
      if (later.kind === "refused") return refusal(owner.id, later.refusal, parsed.categoryId, parsed.monthStart, currentPeriodKey);
      return failure(later.field === "categoryId"
        ? "Choose an active expense category."
        : "The budget could not be saved. Reload and try again.");
    }
    revalidatePath("/");
    revalidatePath("/categories");
    return { kind: "success", message: "Default saved. It applies to this month and later months." };
  }

  const result = await saveCategoryBudget(owner.id, parsed.categoryId, parsed.monthStart, parsed.limitJpy);
  if (!result.ok) {
    if (result.kind === "refused") return refusal(owner.id, result.refusal, parsed.categoryId, parsed.monthStart, currentPeriodKey);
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
  const currentPeriodKey = await currentPeriod(owner.id);
  if (currentPeriodKey === null) return failure("Budgets are unavailable right now.");
  if (typeof monthStart !== "string" || !isBudgetablePeriodKey(monthStart, currentPeriodKey)) {
    return failure("Budgets are available up to 12 months ahead.");
  }

  if (intent === "remove" || intent === "reset") {
    const result = await removeMonthlyBudget(owner.id, monthStart);
    if (!result.ok) {
      if (result.kind === "refused") return refusal(owner.id, result.refusal, "", monthStart, currentPeriodKey, "reset");
      return failure(intent === "reset" ? "The budget could not be reset. Reload and try again." : "The monthly budget could not be removed. Reload and try again.");
    }
    revalidatePath("/");
    revalidatePath("/categories");
    return { kind: "success", message: intent === "reset" ? "This month now uses the default." : "Monthly budget removed." };
  }

  if (intent !== "save") return failure("Choose a budget action.");
  const limitJpy = formData.get("limitJpy");
  if (typeof limitJpy !== "string" || !/^(0|[1-9][0-9]*)$/.test(limitJpy)) return failure("Enter a non-negative whole-yen monthly budget.", "limitJpy");
  if (isWholeYenTooLarge(limitJpy)) return failure(AMOUNT_TOO_LARGE, "limitJpy");
  const applyTo = parseApplyTo(formData.get("applyTo"));
  if (applyTo === null) return failure("Choose what the budget applies to.");
  if (applyTo === "later") {
    if (monthStart !== currentPeriodKey) return failure("Another month can only be changed for that month.");
    const later = await saveBudgetThisAndLater(owner.id, null, limitJpy);
    if (!later.ok) {
      if (later.kind === "refused") return refusal(owner.id, later.refusal, "", monthStart, currentPeriodKey);
      if (later.field === "limitJpy") return failure("Enter a non-negative whole-yen monthly budget.", "limitJpy");
      return failure("The monthly budget could not be saved. Reload and try again.");
    }
    revalidatePath("/");
    revalidatePath("/categories");
    return { kind: "success", message: "Default saved. It applies to this month and later months." };
  }

  const result = await saveMonthlyBudget(owner.id, monthStart, limitJpy);
  if (!result.ok) {
    if (result.kind === "refused") return refusal(owner.id, result.refusal, "", monthStart, currentPeriodKey);
    if (result.field === "limitJpy") return failure("Enter a non-negative whole-yen monthly budget.", "limitJpy");
    return failure("The monthly budget could not be saved. Reload and try again.");
  }
  revalidatePath("/");
  revalidatePath("/categories");
  return { kind: "success", message: "Monthly budget saved." };
}
