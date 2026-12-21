"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireOwner } from "@/lib/auth/server";
import { archiveActiveAccount, createAccount, deleteUnusedAccount, updateActiveAccount } from "@/lib/accounts/repository";
import {
  validateAccountDeletionRequest,
  validateAccountInput,
  validateAccountUpdate,
  type AccountFormState,
} from "@/lib/accounts/validation";
import {
  deleteInvestmentValuation,
  listInvestmentAccountStates,
  recordInvestmentValuation,
  setInvestedSoFar,
  updateInvestmentValuation,
} from "@/lib/investments/repository";
import {
  validateInvestedSoFarInput,
  validateInvestmentValueInput,
  type InvestmentValueErrors,
  type InvestmentValueFormState,
} from "@/lib/investments/validation";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function stringField(formData: FormData, field: string): string | undefined {
  const value = formData.get(field);
  return typeof value === "string" ? value : undefined;
}

function checkboxField(formData: FormData, field: string): unknown {
  const value = formData.get(field);
  if (value === null) return false;
  return value === "on" ? true : value;
}

function listScrollQuery(formData: FormData): string {
  const value = stringField(formData, "returnScrollTop");
  return value && /^\d{1,7}$/.test(value) ? `&listScroll=${value}` : "";
}

export async function createAccountAction(_previousState: AccountFormState, formData: FormData): Promise<AccountFormState> {
  const owner = await requireOwner();
  const validation = validateAccountInput({
    name: stringField(formData, "name"),
    accountKind: stringField(formData, "accountKind"),
    currencyCode: stringField(formData, "currencyCode"),
    openingBalance: stringField(formData, "openingBalance"),
    openingAsOf: stringField(formData, "openingAsOf"),
    includeInAssets: checkboxField(formData, "includeInAssets"),
  });

  if (!validation.ok) return { message: "Review the highlighted account details.", errors: validation.errors };

  const result = await createAccount(owner.id, validation.value);
  if (!result.ok) return { message: "The account could not be saved. The Faylo account database may not be deployed yet." };

  revalidatePath("/");
  revalidatePath("/accounts");
  revalidatePath("/transactions/settlement");
  redirect(`/accounts?selected=${result.value}&notice=created${listScrollQuery(formData)}`);
}

export async function updateAccountAction(_previousState: AccountFormState, formData: FormData): Promise<AccountFormState> {
  const owner = await requireOwner();
  const accountId = stringField(formData, "accountId") ?? "";
  if (!UUID_PATTERN.test(accountId)) return { message: "This account could not be found." };

  const validation = validateAccountUpdate(
    stringField(formData, "name"),
    checkboxField(formData, "includeInAssets"),
  );
  if (!validation.ok) return { message: "Review the highlighted account details.", errors: validation.errors };

  const result = await updateActiveAccount(owner.id, accountId, validation.value);
  if (!result.ok) {
    return {
      message: result.kind === "not-found"
        ? "This account is unavailable or archived. Archived accounts are read-only."
        : "The account could not be updated. Try again.",
    };
  }

  revalidatePath("/");
  revalidatePath("/accounts");
  revalidatePath("/transactions/settlement");
  revalidatePath(`/accounts/${accountId}`);
  redirect(`/accounts?selected=${accountId}&notice=saved${listScrollQuery(formData)}`);
}

export async function archiveAccountAction(_previousState: AccountFormState, formData: FormData): Promise<AccountFormState> {
  const owner = await requireOwner();
  const accountId = stringField(formData, "accountId") ?? "";
  if (!UUID_PATTERN.test(accountId)) return { message: "This account could not be found." };
  if (formData.get("confirmArchive") !== "on") {
    return { message: "Confirm that this account will become read-only before archiving it." };
  }

  const result = await archiveActiveAccount(owner.id, accountId);
  if (!result.ok) {
    return {
      message: result.kind === "not-found"
        ? "This account is unavailable or already archived."
        : "The account could not be archived. Try again.",
    };
  }

  revalidatePath("/");
  revalidatePath("/accounts");
  revalidatePath("/transactions/settlement");
  revalidatePath(`/accounts/${accountId}`);
  redirect(`/accounts?selected=${accountId}&notice=archived${listScrollQuery(formData)}`);
}

export async function deleteAccountAction(_previousState: AccountFormState, formData: FormData): Promise<AccountFormState> {
  const owner = await requireOwner();
  const validation = validateAccountDeletionRequest(
    stringField(formData, "accountId"),
    stringField(formData, "confirmationName"),
  );
  if (!validation.ok) {
    return {
      message: validation.kind === "invalid-account"
        ? "This account could not be found."
        : "Type the account name exactly to confirm permanent deletion.",
    };
  }

  const result = await deleteUnusedAccount(
    owner.id,
    validation.value.accountId,
    validation.value.confirmationName,
  );
  if (!result.ok) {
    if (result.kind === "not-found") return { message: "This account is unavailable or no longer exists." };
    if (result.kind === "blocked") {
      return { message: "This account has transactions, linked payment methods, or other linked records. Archive it instead." };
    }
    if (result.kind === "confirmation-required") {
      return { message: "The account name did not match. Enter the current account name exactly and try again." };
    }
    return { message: "The account could not be deleted safely. Try again." };
  }

  revalidatePath("/");
  revalidatePath("/accounts");
  revalidatePath("/transactions/settlement");
  revalidatePath(`/accounts/${validation.value.accountId}`);
  redirect(`/accounts?notice=deleted${listScrollQuery(formData)}`);
}

// Investment valuations (#107). The account must be an active investment account of this owner, and the owner's
// local date comes from the same read that checks it. The database repeats every rule.
async function investmentAccountForOwner(ownerId: string, accountId: string) {
  const states = await listInvestmentAccountStates(ownerId);
  if (!states.ok) return { ok: false as const, message: "Account values could not be loaded. Try again." };
  const account = states.value.find((candidate) => candidate.accountId === accountId);
  if (!account) return { ok: false as const, message: "This account could not be found." };
  if (account.status !== "active") return { ok: false as const, message: "Archived accounts are read-only." };
  return { ok: true as const, account };
}

function valuationFailureMessage(result: { kind: string; message?: string }): string {
  if (result.kind === "not-found") return "This value or account is no longer available.";
  if (result.message) return result.message;
  return "The value could not be saved. Try again.";
}

export async function saveInvestmentValueAction(
  _previousState: InvestmentValueFormState,
  formData: FormData,
): Promise<InvestmentValueFormState> {
  const owner = await requireOwner();
  const accountId = stringField(formData, "accountId") ?? "";
  if (!UUID_PATTERN.test(accountId)) return { message: "This account could not be found." };

  const account = await investmentAccountForOwner(owner.id, accountId);
  if (!account.ok) return { message: account.message };

  const validation = validateInvestmentValueInput(
    {
      valuedOn: stringField(formData, "valuedOn"),
      value: stringField(formData, "value"),
      investedSoFar: stringField(formData, "investedSoFar"),
    },
    account.account.localToday,
  );
  if (!validation.ok) return { message: "Review the highlighted value.", errors: validation.errors };

  const result = await recordInvestmentValuation(owner.id, accountId, validation.value);
  if (!result.ok) return { message: valuationFailureMessage(result) };

  revalidatePath("/");
  revalidatePath("/accounts");
  redirect(`/accounts?selected=${accountId}&notice=value-saved${listScrollQuery(formData)}`);
}

export async function updateInvestmentValueAction(
  _previousState: InvestmentValueFormState,
  formData: FormData,
): Promise<InvestmentValueFormState> {
  const owner = await requireOwner();
  const accountId = stringField(formData, "accountId") ?? "";
  const valuationId = stringField(formData, "valuationId") ?? "";
  if (!UUID_PATTERN.test(accountId) || !UUID_PATTERN.test(valuationId)) return { message: "This value could not be found." };

  const account = await investmentAccountForOwner(owner.id, accountId);
  if (!account.ok) return { message: account.message };

  const validation = validateInvestmentValueInput(
    { valuedOn: stringField(formData, "valuedOn"), value: stringField(formData, "value") },
    account.account.localToday,
  );
  if (!validation.ok) return { message: "Review the highlighted value.", errors: validation.errors };

  const result = await updateInvestmentValuation(owner.id, valuationId, validation.value);
  if (!result.ok) return { message: valuationFailureMessage(result) };

  revalidatePath("/");
  revalidatePath("/accounts");
  redirect(`/accounts?selected=${accountId}&notice=value-saved${listScrollQuery(formData)}`);
}

export async function deleteInvestmentValueAction(
  _previousState: InvestmentValueFormState,
  formData: FormData,
): Promise<InvestmentValueFormState> {
  const owner = await requireOwner();
  const accountId = stringField(formData, "accountId") ?? "";
  const valuationId = stringField(formData, "valuationId") ?? "";
  if (!UUID_PATTERN.test(accountId) || !UUID_PATTERN.test(valuationId)) return { message: "This value could not be found." };
  if (formData.get("confirmDelete") !== "on") return { message: "Confirm that this value will be deleted." };

  const account = await investmentAccountForOwner(owner.id, accountId);
  if (!account.ok) return { message: account.message };

  const result = await deleteInvestmentValuation(owner.id, valuationId);
  if (!result.ok) return { message: valuationFailureMessage(result) };

  revalidatePath("/");
  revalidatePath("/accounts");
  redirect(`/accounts?selected=${accountId}&notice=value-deleted${listScrollQuery(formData)}`);
}

// Says which field is wrong, for the field errors of the invested-so-far form (#109).
function investedSoFarInputMessage(errors: InvestmentValueErrors): string {
  if (errors.investedSoFar && errors.investedSoFarOn) return "Review the amount invested so far and its date.";
  if (errors.investedSoFarOn) return "Review the invested-on date: enter a real date, not after today.";
  return "Review the amount invested so far: digits only, for example 1000000.";
}

// Maps a failed invested-so-far save to a sentence about the amount or the date. The database message decides which.
function investedSoFarFailureMessage(result: { kind: string; message?: string }): string {
  if (result.kind === "not-found") return "This account is no longer available.";
  if (result.kind === "rejected" && /date/.test(result.message ?? "")) {
    return "The invested-so-far date must be a real date, not after today.";
  }
  if (result.kind === "rejected" && /amount|precision/.test(result.message ?? "")) {
    return "The amount invested so far must be zero or more, using the currency's precision (whole yen for JPY).";
  }
  if (result.kind === "rejected") return "Invested so far could not be saved. Check the account and try again.";
  return "Invested so far could not be saved. Try again.";
}

// Invested so far (#109): set or corrected after the first valuation. The same owner and active-investment checks apply.
export async function saveInvestedSoFarAction(
  _previousState: InvestmentValueFormState,
  formData: FormData,
): Promise<InvestmentValueFormState> {
  const owner = await requireOwner();
  const accountId = stringField(formData, "accountId") ?? "";
  if (!UUID_PATTERN.test(accountId)) return { message: "This account could not be found." };

  const account = await investmentAccountForOwner(owner.id, accountId);
  if (!account.ok) return { message: account.message };

  const validation = validateInvestedSoFarInput(
    { investedSoFar: stringField(formData, "investedSoFar"), investedSoFarOn: stringField(formData, "investedSoFarOn") },
    account.account.localToday,
  );
  if (!validation.ok) return { message: investedSoFarInputMessage(validation.errors), errors: validation.errors };

  const result = await setInvestedSoFar(owner.id, accountId, validation.value);
  if (!result.ok) return { message: investedSoFarFailureMessage(result) };

  revalidatePath("/");
  revalidatePath("/accounts");
  redirect(`/accounts?selected=${accountId}&notice=invested-saved${listScrollQuery(formData)}`);
}
