"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireOwner } from "@/lib/auth/server";
import { parseCategoryIconField } from "@/lib/categories/icons";
import { parseOpenParents } from "@/lib/categories/open-parents";
import { moveRefusalMessage } from "@/lib/categories/move-refusal";
import { getCategoryWithParent, hasSubcategories, isCategorySetUp, moveSubcategory } from "@/lib/categories/structure-repository";
import { topLevelCreateMode } from "@/lib/categories/structure";
import { parseCategoryTintField } from "@/lib/categories/tints";
import { transactionActionHref } from "@/lib/transactions/workspace-url";
import { MAX_NAME_LENGTH, MAX_REASON_LENGTH, NAME_TOO_LONG, longerThan } from "@/lib/validation-limits";
import {
  archiveCategory,
  archivePaymentMethod,
  correctTransaction,
  createCategory,
  createParentCategory,
  createPaymentMethod,
  deletePaymentMethod,
  postAccountTransfer,
  postBalanceAdjustment,
  postCardSettlement,
  postTransaction,
  renameCategory,
  renamePaymentMethod,
  voidTransaction,
} from "@/lib/transactions/repository";
import { confirmTransactionReportingFxSuggestion, overrideTransactionReportingFx } from "@/lib/transactions/fx-service";
import { validateReportingFxOverride, type ReportingFxFormState } from "@/lib/transactions/fx-validation";
import {
  createPaymentMethodFailureMessage,
  deletePaymentMethodFailureMessage,
  validateAccountTransferInput,
  validateBalanceAdjustmentInput,
  validateCardSettlementInput,
  validateCategoryInput,
  validatePaymentMethodInput,
  validateTransactionId,
  validateTransactionInput,
  validateVoidReason,
  type AccountMovementField,
  type AccountMovementFormState,
  type CardSettlementField,
  type CardSettlementFormState,
  type CategoryFormState,
  type PaymentMethodFormState,
  type TransactionFormState,
} from "@/lib/transactions/validation";

function stringField(formData: FormData, field: string): string | undefined {
  const value = formData.get(field);
  return typeof value === "string" ? value : undefined;
}

function transactionFields(formData: FormData) {
  return {
    transactionKind: stringField(formData, "transactionKind"),
    amount: stringField(formData, "amount"),
    currencyCode: stringField(formData, "currencyCode"),
    occurredOn: stringField(formData, "occurredOn"),
    categoryId: stringField(formData, "categoryId"),
    paymentMethodId: stringField(formData, "paymentMethodId") ?? "",
    merchant: stringField(formData, "merchant"),
    note: stringField(formData, "note"),
    idempotencyKey: stringField(formData, "idempotencyKey"),
  };
}

export async function createTransactionAction(_previous: TransactionFormState, formData: FormData): Promise<TransactionFormState> {
  const owner = await requireOwner();
  const validation = validateTransactionInput(transactionFields(formData));
  if (!validation.ok) return { message: "Review the highlighted transaction details.", errors: validation.errors };

  const result = await postTransaction(owner.id, validation.value);
  if (!result.ok) {
    return {
      message: result.kind === "unavailable" ? "The transaction could not be saved. Try again." : result.message ?? "The transaction could not be saved.",
      errors: result.field ? { [result.field]: result.message ?? "Check this field and try again." } : undefined,
    };
  }
  revalidatePath("/");
  revalidatePath("/transactions");
  revalidatePath(`/transactions/${result.value}`);
  redirect(transactionActionHref(stringField(formData, "returnTo"), result.value, { notice: "created" }, stringField(formData, "returnScrollTop")));
}

export async function recordCardSettlementAction(_previous: CardSettlementFormState, formData: FormData): Promise<CardSettlementFormState> {
  const owner = await requireOwner();
  const validation = validateCardSettlementInput({
    amount: stringField(formData, "amount"),
    currencyCode: stringField(formData, "currencyCode"),
    occurredOn: stringField(formData, "occurredOn"),
    paymentMethodId: stringField(formData, "paymentMethodId"),
    accountId: stringField(formData, "accountId"),
    note: stringField(formData, "note"),
    idempotencyKey: stringField(formData, "idempotencyKey"),
  });
  if (!validation.ok) return { message: "Review the highlighted settlement details.", errors: validation.errors };

  const result = await postCardSettlement(owner.id, validation.value);
  if (!result.ok) {
    const field = result.field as CardSettlementField | undefined;
    return {
      message: result.kind === "unavailable" ? "The card settlement could not be saved. Try again." : result.message ?? "The card settlement could not be saved.",
      errors: field ? { [field]: result.message ?? "Check this field and try again." } : undefined,
    };
  }
  revalidatePath("/");
  revalidatePath("/transactions");
  revalidatePath("/transactions/settlement");
  revalidatePath(`/transactions/${result.value}`);
  redirect(transactionActionHref(stringField(formData, "returnTo"), result.value, { notice: "settled" }, stringField(formData, "returnScrollTop")));
}

export async function postAccountTransferAction(_previous: AccountMovementFormState, formData: FormData): Promise<AccountMovementFormState> {
  const owner = await requireOwner();
  const validation = validateAccountTransferInput({
    sourceAccountId: stringField(formData, "sourceAccountId"),
    destinationAccountId: stringField(formData, "destinationAccountId"),
    sentAmount: stringField(formData, "sentAmount"),
    receivedAmount: stringField(formData, "receivedAmount"),
    occurredOn: stringField(formData, "occurredOn"),
    note: stringField(formData, "note"),
    idempotencyKey: stringField(formData, "idempotencyKey"),
  });
  if (!validation.ok) return { message: validation.message ?? "Review the highlighted transfer details.", errors: validation.errors };

  const result = await postAccountTransfer(owner.id, validation.value);
  if (!result.ok) {
    const field = result.field as AccountMovementField | undefined;
    return {
      message: result.kind === "unavailable" ? "The transfer could not be saved. Try again." : result.message ?? "The transfer could not be saved.",
      errors: field ? { [field]: result.message ?? "Check this field and try again." } : undefined,
    };
  }
  revalidatePath("/");
  revalidatePath("/accounts");
  revalidatePath(`/accounts/${validation.value.sourceAccountId}`);
  revalidatePath(`/accounts/${validation.value.destinationAccountId}`);
  revalidatePath("/transactions");
  revalidatePath("/transactions/transfer");
  revalidatePath(`/transactions/${result.value}`);
  redirect(transactionActionHref(stringField(formData, "returnTo"), result.value, { notice: "transferred" }, stringField(formData, "returnScrollTop")));
}

export async function postBalanceAdjustmentAction(_previous: AccountMovementFormState, formData: FormData): Promise<AccountMovementFormState> {
  const owner = await requireOwner();
  const validation = validateBalanceAdjustmentInput({
    accountId: stringField(formData, "accountId"),
    amount: stringField(formData, "amount"),
    occurredOn: stringField(formData, "occurredOn"),
    reason: stringField(formData, "reason"),
    idempotencyKey: stringField(formData, "idempotencyKey"),
  });
  if (!validation.ok) return { message: validation.message ?? "Review the highlighted adjustment details.", errors: validation.errors };

  const result = await postBalanceAdjustment(owner.id, validation.value);
  if (!result.ok) {
    const field = result.field as AccountMovementField | undefined;
    return {
      message: result.kind === "unavailable" ? "The adjustment could not be saved. Try again." : result.message ?? "The adjustment could not be saved.",
      errors: field ? { [field]: result.message ?? "Check this field and try again." } : undefined,
    };
  }
  revalidatePath("/");
  revalidatePath("/accounts");
  revalidatePath(`/accounts/${validation.value.accountId}`);
  revalidatePath("/transactions");
  revalidatePath("/transactions/adjustment");
  revalidatePath(`/transactions/${result.value}`);
  redirect(transactionActionHref(stringField(formData, "returnTo"), result.value, { notice: "adjusted" }, stringField(formData, "returnScrollTop")));
}

export async function correctTransactionAction(_previous: TransactionFormState, formData: FormData): Promise<TransactionFormState> {
  const owner = await requireOwner();
  const transactionId = stringField(formData, "transactionId");
  if (!validateTransactionId(transactionId)) return { message: "This transaction could not be found." };
  const reason = stringField(formData, "correctionReason")?.trim() ?? "";
  if (!reason) return { message: "Explain why this transaction is being corrected." };
  if (longerThan(reason, MAX_REASON_LENGTH)) return { message: "Keep the explanation to 500 characters or fewer." };
  const validation = validateTransactionInput(transactionFields(formData));
  if (!validation.ok) return { message: "Review the highlighted replacement details.", errors: validation.errors };

  const result = await correctTransaction(owner.id, transactionId, reason, validation.value);
  if (!result.ok) {
    return {
      message: result.kind === "unavailable" ? "The correction could not be saved. The original transaction was not changed. Try again." : result.message ?? "The correction could not be saved. The original transaction remains unchanged.",
      errors: result.field ? { [result.field]: result.message ?? "Check this field and try again." } : undefined,
    };
  }
  revalidatePath("/");
  revalidatePath("/transactions");
  revalidatePath(`/transactions/${transactionId}`);
  revalidatePath(`/transactions/${result.value}`);
  redirect(transactionActionHref(stringField(formData, "returnTo"), result.value, { notice: "corrected" }, stringField(formData, "returnScrollTop")));
}

export async function voidTransactionAction(_previous: TransactionFormState, formData: FormData): Promise<TransactionFormState> {
  const owner = await requireOwner();
  const transactionId = stringField(formData, "transactionId");
  if (!validateTransactionId(transactionId)) return { message: "This transaction could not be found." };
  const reason = stringField(formData, "reason");
  const reasonError = validateVoidReason(reason);
  if (reasonError) return { message: reasonError };
  const result = await voidTransaction(owner.id, transactionId, reason!.trim());
  if (!result.ok) return { message: result.message ?? "The transaction could not be voided. It may already be voided." };
  revalidatePath("/");
  revalidatePath("/transactions");
  revalidatePath(`/transactions/${transactionId}`);
  redirect(transactionActionHref(stringField(formData, "returnTo"), transactionId, { notice: "voided" }, stringField(formData, "returnScrollTop")));
}

export async function saveReportingFxOverrideAction(
  _previous: ReportingFxFormState,
  formData: FormData,
): Promise<ReportingFxFormState> {
  const owner = await requireOwner();
  const validation = validateReportingFxOverride({
    transactionId: stringField(formData, "transactionId"),
    idempotencyKey: stringField(formData, "idempotencyKey"),
    rate: stringField(formData, "rate"),
    effectiveOn: stringField(formData, "effectiveOn"),
    note: stringField(formData, "note"),
  });
  if (!validation.ok) return { message: "Review the rate, effective date, and explanation.", errors: validation.errors };

  const result = await overrideTransactionReportingFx({
    ownerId: owner.id,
    ...validation.value,
  });
  if (!result.ok) return { message: result.message };
  revalidatePath("/");
  revalidatePath("/transactions");
  revalidatePath(`/transactions/${validation.value.transactionId}`);
  redirect(transactionActionHref(stringField(formData, "returnTo"), validation.value.transactionId, { fx: "updated" }, stringField(formData, "returnScrollTop")));
}

// "Try again" and "Try lookup again": saves nothing. The redirect re-runs the read-only suggestion on the next render.
export async function retryReportingFxSuggestionAction(formData: FormData): Promise<never> {
  await requireOwner();
  const transactionId = stringField(formData, "transactionId");
  if (!validateTransactionId(transactionId)) redirect("/transactions");
  redirect(transactionActionHref(stringField(formData, "returnTo"), transactionId, { fx: "retry" }, stringField(formData, "returnScrollTop")));
}

const CONFIRM_NOTICES = {
  changed: "changed",
  unconfirmed: "unconfirmed",
  already_resolved: "already",
  not_applicable: "not-applicable",
  save_failed: "save-failed",
} as const;

// "Use this rate": saves only the rate and rate date the owner saw. A changed provider rate saves nothing.
export async function confirmReportingFxSuggestionAction(formData: FormData): Promise<never> {
  const owner = await requireOwner();
  const transactionId = stringField(formData, "transactionId") ?? "";
  if (!validateTransactionId(transactionId)) redirect("/transactions");
  const outcome = await confirmTransactionReportingFxSuggestion({
    ownerId: owner.id,
    transactionId,
    idempotencyKey: stringField(formData, "idempotencyKey") ?? "",
    rate: stringField(formData, "rate") ?? "",
    effectiveOn: stringField(formData, "effectiveOn") ?? "",
  });
  const returnTo = stringField(formData, "returnTo");
  const scrollTop = stringField(formData, "returnScrollTop");
  if (outcome === "saved") {
    revalidatePath("/");
    revalidatePath("/transactions");
    revalidatePath(`/transactions/${transactionId}`);
    redirect(transactionActionHref(returnTo, transactionId, { fx: "suggested" }, scrollTop));
  }
  // Every other outcome saves nothing; the notice says which case it was.
  const notice = CONFIRM_NOTICES[outcome];
  redirect(transactionActionHref(returnTo, transactionId, { fx: notice }, scrollTop));
}

const CATEGORY_RETURN_MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
const CATEGORY_RETURN_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function categoryActionReturnTo(formData: FormData, notice: "categoryCreated" | "categorySaved" | "categoryArchived" | "categoryMoved", openParentId?: string): string {
  const fallback = `/categories?${notice}=1`;
  const candidate = formData.get("returnTo");
  if (typeof candidate !== "string" || candidate.length > 8_000 || !candidate.startsWith("/")
    || candidate.startsWith("//") || candidate.includes("\\") || /[\u0000-\u001f\u007f]/.test(candidate)) return fallback;

  let parsed: URL;
  try {
    parsed = new URL(candidate, "https://faylo.invalid");
  } catch {
    return fallback;
  }
  if (parsed.origin !== "https://faylo.invalid") return fallback;
  if (parsed.pathname !== "/categories") return fallback;

  const query = new URLSearchParams();
  const month = parsed.searchParams.get("month");
  if (month && CATEGORY_RETURN_MONTH_PATTERN.test(month)) query.set("month", month);
  // The tab and the expanded parents (#200) come back too, so a save leaves the list as the owner had it.
  if (parsed.searchParams.get("tab") === "income") query.set("tab", "income");
  const open = parseOpenParents(parsed.searchParams.get("open") ?? "");
  // A moved subcategory's new parent opens, so the owner sees the row it went to (#200 B2).
  if (openParentId && CATEGORY_RETURN_ID_PATTERN.test(openParentId) && !open.includes(openParentId)) open.push(openParentId);
  if (open.length > 0) query.set("open", open.join(","));
  const selected = parsed.searchParams.get("selected");
  if (selected && CATEGORY_RETURN_ID_PATTERN.test(selected)) query.set("selected", selected);
  const listScroll = formData.get("returnScrollTop");
  if (typeof listScroll === "string" && /^\d{1,7}$/.test(listScroll) && Number(listScroll) <= 1_000_000) query.set("listScroll", listScroll);
  query.set(notice, "1");
  return `/categories?${query.toString()}`;
}

// A top-level category gets its "Other <Name>" subcategory in the same transaction (#200 decision 1) once the owner has
// completed setup or has a subcategory. The legacy flat state (not set up, no subcategories) keeps the plain insert.
async function createTopLevelCategory(ownerId: string, input: Parameters<typeof createCategory>[1]) {
  const setUp = await isCategorySetUp(ownerId);
  const withSubcategories = setUp === true ? null : await hasSubcategories(ownerId);
  // A failed read is never "no": a plain insert would leave a parent without its "Other" subcategory (decision 1).
  const mode = topLevelCreateMode(setUp, withSubcategories);
  if (mode === "with-other") return createParentCategory(ownerId, input);
  if (mode === "unavailable") return { ok: false as const, kind: "unavailable" as const };
  return createCategory(ownerId, input);
}

export async function createCategoryAction(_previous: CategoryFormState, formData: FormData): Promise<CategoryFormState> {
  const owner = await requireOwner();
  const validation = validateCategoryInput({
    kind: stringField(formData, "kind"),
    name: stringField(formData, "name"),
    parentId: stringField(formData, "parentId") ?? "",
    icon: stringField(formData, "icon") ?? "",
    tint: formData.has("tint") ? (stringField(formData, "tint") ?? "") : undefined,
  });
  if (!validation.ok) return { message: "Review the category details.", errors: validation.errors };
  const result = validation.value.parentId ? await createCategory(owner.id, validation.value) : await createTopLevelCategory(owner.id, validation.value);
  if (!result.ok && result.kind === "rejected" && result.field === "name") return { message: "Choose another name.", errors: { name: "This name is already used here. Names ignore capitals." } };
  if (!result.ok) return { message: result.kind === "rejected" ? result.message ?? "Choose an active parent category of the same kind." : "The category could not be saved. Try again." };
  revalidatePath("/");
  revalidatePath("/transactions");
  revalidatePath("/transactions/new");
  revalidatePath("/categories");
  redirect(categoryActionReturnTo(formData, "categoryCreated"));
}

export async function renameCategoryAction(_previous: CategoryFormState, formData: FormData): Promise<CategoryFormState> {
  const owner = await requireOwner();
  const categoryId = stringField(formData, "categoryId");
  const name = stringField(formData, "name")?.trim() ?? "";
  if (!validateTransactionId(categoryId)) return { message: "This category could not be found." };
  if (!name) return { message: "Enter a category name." };
  if (longerThan(name, MAX_NAME_LENGTH)) return { message: "Review the category details.", errors: { name: NAME_TOO_LONG } };
  // The settings form always submits the icon field: empty clears the saved icon back to the name default (#129).
  const icon = parseCategoryIconField(stringField(formData, "icon"));
  if (!icon.ok) return { message: "Choose an icon from the list." };
  // The colour field is sent only once the owner has touched the colour or the category stores one (see colour-choice.ts).
  const tint = parseCategoryTintField(formData.has("tint") ? (stringField(formData, "tint") ?? "") : undefined);
  if (!tint.ok) return { message: "Choose a colour from the list." };
  const result = await renameCategory(owner.id, categoryId, name, icon.value, tint.value);
  if (!result.ok && result.kind === "rejected" && result.field === "name") return { message: "Choose another name.", errors: { name: "This name is already used here. Names ignore capitals." } };
  if (!result.ok) return { message: result.kind === "not-found" ? "This category is archived or unavailable." : "The category name could not be saved." };
  revalidatePath("/");
  revalidatePath("/transactions");
  revalidatePath("/transactions/new");
  revalidatePath("/categories");
  redirect(categoryActionReturnTo(formData, "categorySaved"));
}

// Moves a subcategory under another active parent of the same kind (#200, decision 18 and 26). The whole history moves with it;
// the database checks the current period's budget rules and refuses with the amounts it needs.
export async function moveSubcategoryAction(_previous: CategoryFormState, formData: FormData): Promise<CategoryFormState> {
  const owner = await requireOwner();
  const categoryId = stringField(formData, "categoryId");
  const newParentId = stringField(formData, "newParentId");
  if (!validateTransactionId(categoryId) || !validateTransactionId(newParentId)) return { message: "Choose a category to move into." };
  const subcategory = await getCategoryWithParent(owner.id, categoryId as string);
  const target = await getCategoryWithParent(owner.id, newParentId as string);
  const result = await moveSubcategory(owner.id, categoryId as string, newParentId as string);
  if (!result.ok) {
    if (result.kind === "refused") {
      const message = moveRefusalMessage(result.refusal, { subcategory: subcategory?.name ?? "This subcategory", target: target?.name ?? "that category" });
      if (message) return { message };
    }
    return { message: result.kind === "not-found" ? "This subcategory is archived or unavailable." : "The subcategory could not be moved. Try again." };
  }
  revalidatePath("/");
  revalidatePath("/transactions");
  revalidatePath("/transactions/new");
  revalidatePath("/categories");
  redirect(categoryActionReturnTo(formData, "categoryMoved", newParentId as string));
}

export async function archiveCategoryAction(_previous: CategoryFormState, formData: FormData): Promise<CategoryFormState> {
  const owner = await requireOwner();
  const categoryId = stringField(formData, "categoryId");
  if (!validateTransactionId(categoryId)) return { message: "This category could not be found." };
  if (formData.get("confirmArchive") !== "on") return { message: "Confirm that this category will no longer be available for new transactions." };
  const result = await archiveCategory(owner.id, categoryId);
  if (!result.ok) return { message: result.kind === "not-found" ? "This category is archived or unavailable." : "The category could not be archived." };
  revalidatePath("/");
  revalidatePath("/transactions");
  revalidatePath("/transactions/new");
  revalidatePath("/categories");
  redirect(categoryActionReturnTo(formData, "categoryArchived"));
}

export async function createPaymentMethodAction(_previous: PaymentMethodFormState, formData: FormData): Promise<PaymentMethodFormState> {
  const owner = await requireOwner();
  const validation = validatePaymentMethodInput({
    name: stringField(formData, "name"),
    methodKind: stringField(formData, "methodKind"),
    linkedAccountId: stringField(formData, "linkedAccountId") ?? "",
  });
  if (!validation.ok) return { message: "Review the payment method details.", errors: validation.errors };
  const result = await createPaymentMethod(owner.id, validation.value);
  if (!result.ok) return { message: createPaymentMethodFailureMessage(result) };
  revalidatePath("/transactions");
  revalidatePath("/transactions/new");
  revalidatePath("/transactions/settlement");
  revalidatePath("/settings");
  redirect(`/settings?methodCreated=1&draftReset=${randomUUID()}`, "replace");
}

export async function renamePaymentMethodAction(_previous: PaymentMethodFormState, formData: FormData): Promise<PaymentMethodFormState> {
  const owner = await requireOwner();
  const methodId = stringField(formData, "methodId");
  const name = stringField(formData, "name")?.trim() ?? "";
  if (!validateTransactionId(methodId)) return { message: "This payment method could not be found." };
  if (!name) return { errors: { name: "Enter a payment method name." } };
  if (longerThan(name, MAX_NAME_LENGTH)) return { errors: { name: NAME_TOO_LONG } };
  const result = await renamePaymentMethod(owner.id, methodId, name);
  if (!result.ok) return { message: result.kind === "not-found" ? "This payment method is archived or unavailable." : "The payment method name could not be saved." };
  revalidatePath("/transactions");
  revalidatePath("/transactions/new");
  revalidatePath("/transactions/settlement");
  revalidatePath("/settings");
  redirect(`/settings?methodSaved=1&methodId=${encodeURIComponent(methodId)}&draftReset=${randomUUID()}`, "replace");
}

export async function archivePaymentMethodAction(_previous: PaymentMethodFormState, formData: FormData): Promise<PaymentMethodFormState> {
  const owner = await requireOwner();
  const methodId = stringField(formData, "methodId");
  if (!validateTransactionId(methodId)) return { message: "This payment method could not be found." };
  if (formData.get("confirmArchive") !== "on") return { errors: { confirmArchive: "Confirm that this payment method will no longer be available for new transactions." } };
  const result = await archivePaymentMethod(owner.id, methodId);
  if (!result.ok) return { message: result.kind === "not-found" ? "This payment method is archived or unavailable." : "The payment method could not be archived." };
  revalidatePath("/transactions");
  revalidatePath("/transactions/new");
  revalidatePath("/transactions/settlement");
  revalidatePath("/settings");
  // The hash keeps the section, and with it the notice, in view, as Delete does (#290).
  redirect(`/settings?methodArchived=1&methodId=${encodeURIComponent(methodId)}&draftReset=${randomUUID()}#transactions`, "replace");
}

export async function deletePaymentMethodAction(_previous: PaymentMethodFormState, formData: FormData): Promise<PaymentMethodFormState> {
  const owner = await requireOwner();
  const methodId = stringField(formData, "methodId");
  if (!validateTransactionId(methodId)) return { message: "This payment method could not be found." };
  const result = await deletePaymentMethod(owner.id, methodId);
  if (!result.ok) return { message: deletePaymentMethodFailureMessage(result.kind) };
  revalidatePath("/transactions");
  revalidatePath("/transactions/new");
  revalidatePath("/transactions/settlement");
  revalidatePath("/settings");
  // The hash keeps the section, and with it the success line, in view; without it the page returns to its top (#289).
  redirect(`/settings?methodDeleted=1&methodId=${encodeURIComponent(methodId)}&draftReset=${randomUUID()}#transactions`, "replace");
}
