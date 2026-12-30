"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireOwner } from "@/lib/auth/server";
import { archiveActiveAccount, createAccount, deleteUnusedAccount, getAccount, updateActiveAccount } from "@/lib/accounts/repository";
import { parseAccountAppearance } from "@/lib/accounts/tile";
import {
  canCorrectOpening,
  CORRECTION_NOT_SAVED,
  NOTHING_CHANGED,
  validateOpeningCorrection,
  type OpeningCorrectionFormState,
  type OpeningCorrectionValues,
} from "@/lib/accounts/opening-correction";
import { correctAccountOpening } from "@/lib/accounts/opening-corrections-repository";
import { dateInTimezone } from "@/lib/transactions/presentation";
import { getUserTimezone } from "@/lib/transactions/repository";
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
  deleteGoldEntry,
  listGoldEntries,
  recordGoldEntry,
  updateGoldEntry,
  type GoldMutationResult,
} from "@/lib/gold/repository";
import { firstOversellDate, startingHoldingProblem, type GoldEntry } from "@/lib/gold/ledger";
import { startingSaveMessage } from "@/lib/gold/summary";
import { validateGoldEntryInput, type GoldEntryFormState } from "@/lib/gold/validation";
import { findInvestmentState } from "@/lib/investments/account-lookup";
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
  // A gold account has no opening balance: it starts with its starting holding (#110), so its baseline is zero, dated today.
  const isGold = stringField(formData, "accountKind") === "gold";
  const goldBaseline = isGold
    ? { openingBalance: "0", openingAsOf: dateInTimezone(new Date(), await getUserTimezone(owner.id)) }
    : { openingBalance: stringField(formData, "openingBalance"), openingAsOf: stringField(formData, "openingAsOf") };
  const validation = validateAccountInput({
    name: stringField(formData, "name"),
    accountKind: stringField(formData, "accountKind"),
    currencyCode: isGold ? "JPY" : stringField(formData, "currencyCode"),
    openingBalance: goldBaseline.openingBalance,
    openingAsOf: goldBaseline.openingAsOf,
    includeInAssets: checkboxField(formData, "includeInAssets"),
  });

  if (!validation.ok) return { message: "Review the highlighted account details.", errors: validation.errors };
  const appearance = parseAccountAppearance({ icon: stringField(formData, "icon"), tint: stringField(formData, "tint") });
  if (!appearance.ok) return { message: appearance.message };

  const result = await createAccount(owner.id, validation.value, appearance.value);
  if (!result.ok) return { message: "The account could not be saved. Try again." };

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
  const appearance = parseAccountAppearance({ icon: stringField(formData, "icon"), tint: stringField(formData, "tint") });
  if (!appearance.ok) return { message: appearance.message };

  const result = await updateActiveAccount(owner.id, accountId, { ...validation.value, appearance: appearance.value });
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

// Correct an opening balance or opening date (#285). The database repeats every rule and keeps the old values.
export async function correctOpeningAction(_previousState: OpeningCorrectionFormState, formData: FormData): Promise<OpeningCorrectionFormState> {
  const owner = await requireOwner();
  const accountId = stringField(formData, "accountId") ?? "";
  const refused: OpeningCorrectionValues = {
    openingBalance: stringField(formData, "openingBalance") ?? "",
    openingAsOf: stringField(formData, "openingAsOf") ?? "",
    reason: stringField(formData, "reason") ?? "",
  };
  const [account, timezone] = await Promise.all([getAccount(owner.id, accountId), getUserTimezone(owner.id)]);
  if (!account.ok) return { message: CORRECTION_NOT_SAVED, refused };
  if (!account.value || !canCorrectOpening(account.value)) return { message: "This account is unavailable, or its opening balance cannot be corrected.", refused };

  const validation = validateOpeningCorrection(refused, account.value, dateInTimezone(new Date(), timezone));
  if (!validation.ok) return { errors: validation.errors, refused };
  if (!validation.changed) return { errors: { openingBalance: NOTHING_CHANGED }, refused };

  const result = await correctAccountOpening(accountId, validation.value);
  if (!result.ok) return { message: result.message, errors: result.errors, refused };

  revalidatePath("/");
  revalidatePath("/accounts");
  revalidatePath("/transactions/settlement");
  revalidatePath(`/accounts/${accountId}`);
  redirect(`/accounts?selected=${accountId}&edit=1&notice=opening-corrected${listScrollQuery(formData)}`);
}

// Where a net worth change goes back to. The drawer's switch (#136) keeps the drawer open on its account; the list's
// row button (#135) returns to the list.
function netWorthReturn(formData: FormData, notice: string): string {
  const selected = stringField(formData, "returnSelected");
  const selectedPart = selected && UUID_PATTERN.test(selected) ? `selected=${selected}&` : "";
  return `/accounts?${selectedPart}notice=${notice}${listScrollQuery(formData)}`;
}

// "Include in net worth" on an excluded row of the Accounts list (#135) or the drawer's switch (#136). It sets only the
// existing include flag; the name is read again from the owner's account, so a row or switch can never rename it.
// Failures redirect back with a notice.
export async function includeAccountInNetWorthAction(formData: FormData): Promise<void> {
  const owner = await requireOwner();
  const accountId = stringField(formData, "accountId") ?? "";
  if (!UUID_PATTERN.test(accountId)) redirect(netWorthReturn(formData, "include-failed"));

  const current = await getAccount(owner.id, accountId);
  if (!current.ok || current.value === null || current.value.status !== "active") redirect(netWorthReturn(formData, "include-failed"));
  const validation = validateAccountUpdate(current.value.name, true);
  if (!validation.ok) redirect(netWorthReturn(formData, "include-failed"));

  const result = await updateActiveAccount(owner.id, accountId, validation.value);
  if (!result.ok) redirect(netWorthReturn(formData, "include-failed"));

  revalidatePath("/");
  revalidatePath("/accounts");
  revalidatePath("/transactions/settlement");
  revalidatePath(`/accounts/${accountId}`);
  redirect(netWorthReturn(formData, "included"));
}

// The drawer's switch turned on (#136): the same rules as the include action, with the flag off. Like the include action it
// reads the name from the owner's account, so the switch sends no name.
export async function excludeAccountFromNetWorthAction(formData: FormData): Promise<void> {
  const owner = await requireOwner();
  const accountId = stringField(formData, "accountId") ?? "";
  if (!UUID_PATTERN.test(accountId)) redirect(netWorthReturn(formData, "exclude-failed"));

  const current = await getAccount(owner.id, accountId);
  if (!current.ok || current.value === null || current.value.status !== "active") redirect(netWorthReturn(formData, "exclude-failed"));
  const validation = validateAccountUpdate(current.value.name, false);
  if (!validation.ok) redirect(netWorthReturn(formData, "exclude-failed"));

  const result = await updateActiveAccount(owner.id, accountId, validation.value);
  if (!result.ok) redirect(netWorthReturn(formData, "exclude-failed"));

  revalidatePath("/");
  revalidatePath("/accounts");
  revalidatePath("/transactions/settlement");
  revalidatePath(`/accounts/${accountId}`);
  redirect(netWorthReturn(formData, "excluded"));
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
  // Only an investment account is found: a gold account id is refused here and goes through goldAccountForOwner (#110 item 12).
  const account = findInvestmentState(states.value, accountId);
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

// Gold entries (#110). The account must be an active gold account of this owner. The entry is checked against the whole
// holding before it is sent, so an oversell is refused with the date, and the database repeats the same rule.
async function goldAccountForOwner(ownerId: string, accountId: string) {
  const account = await getAccount(ownerId, accountId);
  if (!account.ok) return { ok: false as const, message: "Gold entries could not be loaded. Try again." };
  if (!account.value || account.value.accountKind !== "gold") return { ok: false as const, message: "This gold account could not be found." };
  if (account.value.status !== "active") return { ok: false as const, message: "Archived accounts are read-only." };
  return { ok: true as const };
}

function goldFailureMessage(result: Extract<GoldMutationResult, { ok: false }>): string {
  if (result.kind === "not-found") return "This entry or gold account is no longer available.";
  if (result.kind === "rejected") return result.message ?? "This entry could not be saved.";
  return "The entry could not be saved. Try again.";
}

function holdingDateMessage(date: string): string {
  return `Selling more grams than are held on ${date}. Check the grams and the date.`;
}

export async function saveGoldEntryAction(_previousState: GoldEntryFormState, formData: FormData): Promise<GoldEntryFormState> {
  const owner = await requireOwner();
  const accountId = stringField(formData, "accountId") ?? "";
  if (!UUID_PATTERN.test(accountId)) return { message: "This account could not be found." };
  const entryId = stringField(formData, "entryId") ?? "";
  if (entryId && !UUID_PATTERN.test(entryId)) return { message: "This entry could not be found." };

  const account = await goldAccountForOwner(owner.id, accountId);
  if (!account.ok) return { message: account.message };
  const entries = await listGoldEntries(owner.id, accountId);
  if (!entries.ok) return { message: "Gold entries could not be loaded. Try again." };

  // An edit keeps the stored kind; a new entry takes the kind the form posted.
  const existing = entryId ? entries.value.find((entry) => entry.id === entryId) : undefined;
  if (entryId && !existing) return { message: "This entry could not be found." };
  const timezone = await getUserTimezone(owner.id);
  const validation = validateGoldEntryInput(
    {
      kind: existing ? existing.kind : stringField(formData, "kind"),
      occurredOn: stringField(formData, "occurredOn"),
      grams: stringField(formData, "grams"),
      pricePerGram: stringField(formData, "pricePerGram"),
      totalPaid: stringField(formData, "totalPaid"),
    },
    dateInTimezone(new Date(), timezone),
  );
  if (!validation.ok) return { message: "Review the highlighted entry.", errors: validation.errors };

  // Oversell pre-check on the whole holding as it would be after this save.
  const candidate: GoldEntry[] = entries.value.filter((entry) => entry.id !== entryId);
  candidate.push({
    id: entryId || "candidate",
    kind: validation.value.kind,
    occurredOn: validation.value.occurredOn,
    grams: validation.value.grams,
    pricePerGram: validation.value.pricePerGram,
    totalPaid: validation.value.totalPaid,
    updatedAt: "",
    // Only the oversell and starting checks read this candidate; the cost order is the database's (#111).
    createdAt: existing?.createdAt ?? new Date().toISOString(),
  });
  const startingProblem = startingHoldingProblem(candidate);
  if (startingProblem !== null) return { errors: { occurredOn: startingSaveMessage(startingProblem, validation.value.kind, candidate) } };
  const oversold = firstOversellDate(candidate);
  // Shown once, beside the grams field: a form message as well would repeat it (#110 review item 14).
  if (oversold !== null) return { errors: { grams: holdingDateMessage(oversold) } };

  const result = entryId
    ? await updateGoldEntry(owner.id, entryId, validation.value)
    : await recordGoldEntry(owner.id, accountId, validation.value);
  if (!result.ok) return { message: goldFailureMessage(result) };

  revalidatePath("/");
  revalidatePath("/accounts");
  redirect(`/accounts?selected=${accountId}&notice=gold-saved${listScrollQuery(formData)}`);
}

export async function deleteGoldEntryAction(_previousState: GoldEntryFormState, formData: FormData): Promise<GoldEntryFormState> {
  const owner = await requireOwner();
  const accountId = stringField(formData, "accountId") ?? "";
  const entryId = stringField(formData, "entryId") ?? "";
  if (!UUID_PATTERN.test(accountId) || !UUID_PATTERN.test(entryId)) return { message: "This entry could not be found." };
  if (formData.get("confirmDelete") !== "on") return { message: "Confirm that this entry will be deleted." };

  const account = await goldAccountForOwner(owner.id, accountId);
  if (!account.ok) return { message: account.message };
  const entries = await listGoldEntries(owner.id, accountId);
  if (!entries.ok) return { message: "Gold entries could not be loaded. Try again." };
  if (!entries.value.some((entry) => entry.id === entryId)) return { message: "This entry could not be found." };

  // Oversell pre-check: the holding without this entry must never go below zero.
  const remaining: GoldEntry[] = entries.value.filter((entry) => entry.id !== entryId);
  // Decision B (#110): the starting holding cannot go while other entries exist.
  if (startingHoldingProblem(remaining)?.kind === "missing") {
    return { message: "The starting holding can't be deleted while other entries exist. Delete the other entries first." };
  }
  const oversold = firstOversellDate(remaining);
  if (oversold !== null) return { message: `Deleting this entry would leave the holding short on ${oversold}. Delete the later sells first.` };

  const result = await deleteGoldEntry(owner.id, entryId);
  if (!result.ok) return { message: goldFailureMessage(result) };

  revalidatePath("/");
  revalidatePath("/accounts");
  redirect(`/accounts?selected=${accountId}&notice=gold-deleted${listScrollQuery(formData)}`);
}
