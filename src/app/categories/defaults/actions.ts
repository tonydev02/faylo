"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireOwner } from "@/lib/auth/server";
import { budgetRefusalText, monthlyBudgetHref, type BudgetRefusal } from "@/lib/categories/budget-refusal";
import { blockedDefaultText, copyRefusalText, type DefaultChange, type DefaultRefusalText } from "@/lib/categories/default-budget-refusal";
import { copyMonthToDefaults, listDefaultBudgetRows, saveDefaultBudget } from "@/lib/categories/default-budget-repository";
import { defaultBudgetsHref } from "@/lib/categories/default-budgets-link";
import { MONTHLY_SELECTION } from "@/lib/categories/figures";
import { parseOpenParents } from "@/lib/categories/open-parents";
import { getCategoryWithParent, isCategorySetUp } from "@/lib/categories/structure-repository";
import { nextPeriodKey } from "@/lib/dashboard/period-navigation";
import { listReportingPeriods } from "@/lib/dashboard/repository";
import { isWholeYenTooLarge, parseWholeYen, type BudgetActionState } from "@/lib/dashboard/validation";
import { AMOUNT_TOO_LARGE } from "@/lib/validation-limits";
import { validateTransactionId } from "@/lib/transactions/validation";

const UNAVAILABLE = "Budgets are unavailable right now.";
const NOT_SET_UP = "Defaults for categories are available once your categories are set up.";

function failure(message: string, field?: "limitJpy"): BudgetActionState {
  return field ? { kind: "error", message, field } : { kind: "error", message };
}

async function currentPeriod(ownerId: string): Promise<string | null> {
  const periods = await listReportingPeriods(ownerId, 1);
  return periods.ok ? periods.value[0]?.periodKey ?? null : null;
}

// A category default blocks the one-time setup (#202), so an unknown setup state is never "set up".
async function categoriesRefused(ownerId: string): Promise<BudgetActionState | null> {
  const setUp = await isCategorySetUp(ownerId);
  if (setUp === null) return failure(UNAVAILABLE);
  return setUp ? null : failure(NOT_SET_UP);
}

function revalidateBudgets() {
  revalidatePath("/");
  revalidatePath("/categories");
  revalidatePath("/categories/defaults");
}

// The Categories address a refusal's link opens, in the blocking month.
function monthHref(periodKey: string, target: NonNullable<DefaultRefusalText["link"]>["target"], parentId: string | null): string {
  if (target === "monthly") return monthlyBudgetHref(periodKey);
  const base = `/categories?month=${periodKey.slice(0, 7)}&tab=expense`;
  if (parentId === null || target === "list") return base;
  return target === "parent" ? `${base}&selected=${parentId}&open=${parentId}` : `${base}&open=${parentId}`;
}

function withLink(text: DefaultRefusalText, periodKey: string, parentId: string | null, field?: "limitJpy"): BudgetActionState {
  return {
    ...failure(text.message, field),
    action: text.link ? { label: text.link.label, href: monthHref(periodKey, text.link.target, parentId) } : undefined,
  };
}

async function saveRefusal(ownerId: string, refusal: BudgetRefusal, categoryId: string | null, amountJpy: string | null, currentKey: string, open: string[]): Promise<BudgetActionState> {
  const category = categoryId === null ? null : await getCategoryWithParent(ownerId, categoryId);
  if (refusal.kind === "blocked_by_period") {
    const change: DefaultChange = categoryId === null
      ? { target: "monthly", amountJpy }
      : { target: "category", categoryId, parentId: category?.parentId ?? null, amountJpy };
    const parent = refusal.categoryId === null ? null : await getCategoryWithParent(ownerId, refusal.categoryId);
    return withLink(blockedDefaultText(refusal, change, parent?.name ?? "The category", currentKey), refusal.periodKey, refusal.categoryId, "limitJpy");
  }
  const text = budgetRefusalText(refusal, {
    categoryName: category?.name ?? "This category",
    parentName: category?.parentName ?? undefined,
    parentId: category?.parentId ?? undefined,
  });
  const target = text.action?.target;
  // The links stay on this page. ActionMessage adds the parents that are already open.
  const href = target === "monthly" ? defaultBudgetsHref({ open, selectedId: MONTHLY_SELECTION })
    : target === "subcategories" && categoryId ? defaultBudgetsHref({ open: [categoryId] })
      : target === "parent" && category?.parentId ? defaultBudgetsHref({ open: [category.parentId], selectedId: category.parentId })
        : null;
  return { ...failure(text.message, "limitJpy"), action: text.action && href ? { label: text.action.label, href } : undefined };
}

// Saves or removes one default (#193). It applies from the current period, which the database decides.
export async function saveDefaultBudgetAction(_previous: BudgetActionState, formData: FormData): Promise<BudgetActionState> {
  const owner = await requireOwner();
  const intent = formData.get("intent");
  if (intent !== "save" && intent !== "remove") return failure("Choose a budget action.");
  const budget = formData.get("budget");
  if (typeof budget !== "string" || (budget !== MONTHLY_SELECTION && !validateTransactionId(budget))) return failure("Choose a budget to change.");
  const categoryId = budget === MONTHLY_SELECTION ? null : budget;
  const amountJpy = intent === "remove" ? null : parseWholeYen(formData.get("limitJpy"));
  if (intent === "save" && amountJpy === null) return failure("Enter a non-negative whole-yen budget.", "limitJpy");
  if (isWholeYenTooLarge(amountJpy)) return failure(AMOUNT_TOO_LARGE, "limitJpy");
  if (categoryId !== null) {
    const refused = await categoriesRefused(owner.id);
    if (refused) return refused;
  }
  const currentKey = await currentPeriod(owner.id);
  if (currentKey === null) return failure(UNAVAILABLE);
  const openValue = formData.get("open");
  const open = parseOpenParents(typeof openValue === "string" ? openValue : "");

  const result = await saveDefaultBudget(owner.id, categoryId, amountJpy);
  if (!result.ok) {
    if (result.kind === "refused") return saveRefusal(owner.id, result.refusal, categoryId, amountJpy, currentKey, open);
    if (result.kind === "missing") return failure("Choose an active expense category.");
    return failure(intent === "remove" ? "The default could not be removed. Reload and try again." : "The default could not be saved. Reload and try again.");
  }
  revalidateBudgets();
  redirect(defaultBudgetsHref({ open, notice: intent === "remove" ? "removed" : "saved" }));
}

// "Use <month>'s budgets as the default" (#193). Offered only while no default exists: it would clear the others.
export async function copyMonthToDefaultsAction(_previous: BudgetActionState, formData: FormData): Promise<BudgetActionState> {
  const owner = await requireOwner();
  const refused = await categoriesRefused(owner.id);
  if (refused) return refused;
  const currentKey = await currentPeriod(owner.id);
  if (currentKey === null) return failure(UNAVAILABLE);
  if (formData.get("periodKey") !== currentKey) return failure("The month has changed. Reload and try again.");
  const rows = await listDefaultBudgetRows(owner.id, currentKey);
  if (rows === null) return failure(UNAVAILABLE);
  if (rows.some((row) => !row.archived && row.defaultJpy !== null)) return failure("Defaults are already set. Reload to see them.");
  // Defaults can start next month when the period start day was moved back; the copy would delete them.
  const nextRows = await listDefaultBudgetRows(owner.id, nextPeriodKey(currentKey));
  if (nextRows === null) return failure(UNAVAILABLE);
  if (nextRows.some((row) => !row.archived && row.defaultJpy !== null)) return failure("Defaults already start next month. Set a value below to start it this month.");

  const result = await copyMonthToDefaults(owner.id, currentKey);
  if (!result.ok) {
    if (result.kind === "missing") return failure("This month has no budgets to copy. Set each value below.");
    if (result.kind === "unavailable") return failure("The budgets could not be copied. Reload and try again.");
    if (result.kind !== "refused") return failure("The budgets could not be copied. Reload and try again.");
    const { refusal } = result;
    if (refusal.kind !== "blocked_by_period") return withLink(copyRefusalText(refusal, currentKey), currentKey, null);
    const parent = refusal.categoryId === null ? null : await getCategoryWithParent(owner.id, refusal.categoryId);
    return withLink(blockedDefaultText(refusal, { target: "month" }, parent?.name ?? "The category", currentKey), refusal.periodKey, refusal.categoryId);
  }
  revalidateBudgets();
  redirect(defaultBudgetsHref({ notice: "copied" }));
}
