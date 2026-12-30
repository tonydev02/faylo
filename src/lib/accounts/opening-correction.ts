import { removeGroupingSeparators } from "../amount-input.ts";
import { amountToMinorUnits, minorUnitsToAmount } from "../money.ts";
import { MAX_REASON_LENGTH, longerThan } from "../validation-limits.ts";
import type { AccountKind } from "./account-kinds.ts";
import { formatMoney } from "./money.ts";
import { formatOpeningDate } from "./presentation.ts";
import { isValidDateOnly, validateOpeningBalance } from "./validation.ts";

// Correct an opening balance or opening date (#285). Pure: the form, the server action and the tests share these rules. The
// database function correct_account_opening repeats every rule and is the only writer.

export type OpeningCorrectionValues = { openingBalance: string; openingAsOf: string; reason: string };
export type OpeningCorrectionErrors = Partial<Record<keyof OpeningCorrectionValues, string>>;
// The refused values come back with the refusal, so the form shows it only while they are unchanged.
export type OpeningCorrectionFormState = { message?: string; errors?: OpeningCorrectionErrors; refused?: OpeningCorrectionValues };
export type OpeningCorrectionInput = { openingBalance: string; openingAsOf: string; reason: string | null };
export type OpeningCorrection = {
  id: string;
  oldBalance: string;
  newBalance: string;
  oldDate: string;
  newDate: string;
  reason: string | null;
  correctedAt: string;
};

export type CorrectableAccount = {
  accountKind: AccountKind;
  currencyCode: string;
  openingBalance: string;
  openingAsOf: string;
  // Today's opening balance plus entries; null before the opening day.
  balance: string | null;
  // The current value of an investment with a typed value. It comes from there, never from the opening balance.
  value: string | null;
};

export const NOTHING_CHANGED = "Change the amount or the date first.";
export const CORRECTION_NOT_SAVED = "The correction could not be saved. Nothing was changed. Try again.";
const DATE_AFTER_TODAY = "The opening date cannot be later than today.";
const DATE_REQUIRED = "Enter an opening date.";
const REASON_TOO_LONG = "Keep the reason to 500 characters or fewer.";

// Gold starts from its starting holding and an archived account is read-only.
export function canCorrectOpening(account: { accountKind: AccountKind; status: "active" | "archived" }): boolean {
  return account.status === "active" && account.accountKind !== "gold";
}

// "+1,200", "007" and ".5" are accepted by the field; the database and the arithmetic take one plain form.
function plainAmount(text: string, currencyCode: string): string {
  const match = /^([+-]?)([0-9]*)(?:\.([0-9]+))?$/.exec(removeGroupingSeparators(text, { signed: true }));
  const whole = (match?.[2] ?? "").replace(/^0+(?=[0-9])/, "") || "0";
  const plain = `${match?.[1] === "-" ? "-" : ""}${whole}${match?.[3] ? `.${match[3]}` : ""}`;
  return minorUnitsToAmount(amountToMinorUnits(plain, currencyCode), currencyCode);
}

export function validateOpeningCorrection(
  fields: OpeningCorrectionValues,
  account: Pick<CorrectableAccount, "currencyCode" | "openingBalance" | "openingAsOf">,
  today: string,
): { ok: true; value: OpeningCorrectionInput; changed: boolean } | { ok: false; errors: OpeningCorrectionErrors } {
  const errors: OpeningCorrectionErrors = {};
  const typed = fields.openingBalance.trim();
  const balanceError = validateOpeningBalance(typed, account.currencyCode);
  if (balanceError) errors.openingBalance = balanceError;
  if (!isValidDateOnly(fields.openingAsOf)) errors.openingAsOf = DATE_REQUIRED;
  else if (fields.openingAsOf > today) errors.openingAsOf = DATE_AFTER_TODAY;
  const reason = fields.reason.trim();
  if (longerThan(reason, MAX_REASON_LENGTH)) errors.reason = REASON_TOO_LONG;
  if (Object.keys(errors).length > 0) return { ok: false, errors };

  const openingBalance = plainAmount(typed, account.currencyCode);
  return {
    ok: true,
    value: { openingBalance, openingAsOf: fields.openingAsOf, reason: reason || null },
    changed: openingBalance !== plainAmount(account.openingBalance, account.currencyCode) || fields.openingAsOf !== account.openingAsOf,
  };
}

// The latest typed value of an investment: the one the account's value comes from.
export type LatestTypedValue = { id: string; valuedOn: string; valueAmount: string };
// The note at the top of the form for an investment (#285). Only the amount is a separate part, so it can be hidden.
export type OpeningCorrectionNote = { before: string; amount: string | null; after: string; link: { label: string; valuationId: string } | null };

// The result line in parts, so each amount can be hidden on its own, and the quiet sentence under it.
export type OpeningCorrectionPreview = {
  before: string;
  amount: string;
  // ", ¥20,000 lower than now" as its amount and its words; null when nothing moves or there is no balance yet.
  difference: { amount: string; words: string } | null;
  note: string | null;
};

// Null while the typed values are not valid. The balance is the opening balance plus the entries, and a date that would leave
// an entry behind is refused, so today's balance moves by exactly the difference of the two opening balances.
export function openingCorrectionPreview(
  account: CorrectableAccount,
  fields: OpeningCorrectionValues,
  today: string,
): OpeningCorrectionPreview | null {
  const validation = validateOpeningCorrection(fields, account, today);
  if (!validation.ok) return null;
  // An investment with a value shows its note instead, so there is no result line.
  if (account.value !== null) return null;
  const code = account.currencyCode;
  const delta = amountToMinorUnits(validation.value.openingBalance, code) - amountToMinorUnits(account.openingBalance, code);
  const zero = BigInt(0);

  const what = account.accountKind === "investment" ? "Ledger balance" : "Today’s balance";
  const totals = "Income, expenses and budgets do not change.";
  // Before its opening day an account has no balance, and no entry can be dated yet.
  if (account.balance === null) {
    return { before: `${what} becomes `, amount: formatMoney(validation.value.openingBalance, code), difference: null, note: totals };
  }
  const now = amountToMinorUnits(account.balance, code);
  if (delta === zero) return { before: `${what} stays `, amount: formatMoney(minorUnitsToAmount(now, code), code), difference: null, note: totals };
  const since = validation.value.openingAsOf > account.openingAsOf ? validation.value.openingAsOf : account.openingAsOf;
  return {
    before: `${what} becomes `,
    amount: formatMoney(minorUnitsToAmount(now + delta, code), code),
    difference: {
      amount: formatMoney(minorUnitsToAmount(delta < zero ? -delta : delta, code), code),
      words: delta < zero ? "lower than now" : "higher than now",
    },
    note: `Every balance since ${formatOpeningDate(since)} moves by the same amount. ${totals}`,
  };
}

// The value comes from the typed values, so the form says where to change it instead of showing a result line.
export function openingCorrectionNote(
  account: Pick<CorrectableAccount, "accountKind" | "currencyCode" | "value">,
  latest: LatestTypedValue | null,
): OpeningCorrectionNote | null {
  if (account.accountKind !== "investment") return null;
  if (account.value === null) {
    return { before: "This account has no value yet. Its value will come from the first value you type.", amount: null, after: "", link: null };
  }
  if (latest === null) {
    return { before: "This does not change the account’s value. It comes from the values you type.", amount: null, after: "", link: null };
  }
  const date = formatOpeningDate(latest.valuedOn);
  return {
    before: "This does not change the account’s value. It comes from the ",
    amount: formatMoney(latest.valueAmount, account.currencyCode),
    after: ` you typed for ${date}, plus later transfers and adjustments.`,
    link: { label: "Was that amount wrong? Change it", valuationId: latest.id },
  };
}

// The database's refusals in the form's words. An unknown message is never shown (#255).
export function openingCorrectionRefusal(error: { code?: string; message?: string; details?: string | null }): Pick<OpeningCorrectionFormState, "message" | "errors"> {
  if (error.code === "P0002") return { message: "This account is no longer available." };
  if (error.code !== "22023") return { message: CORRECTION_NOT_SAVED };
  switch (error.message) {
    case "entries are dated before the new opening date": {
      const match = /^([1-9][0-9]*) (\d{4}-\d{2}-\d{2})$/.exec(error.details ?? "");
      if (!match) return { errors: { openingAsOf: "Entries are dated before this. Choose an earlier date." } };
      const count = match[1] === "1" ? "1 entry is" : `${match[1]} entries are`;
      return { errors: { openingAsOf: `${count} dated before this. Choose ${formatOpeningDate(match[2])} or earlier.` } };
    }
    case "the opening date cannot be after today":
      return { errors: { openingAsOf: DATE_AFTER_TODAY } };
    case "an opening date is required":
      return { errors: { openingAsOf: DATE_REQUIRED } };
    case "the opening balance must be a decimal number":
    case "the opening balance must use the currency precision":
      return { errors: { openingBalance: "Enter an amount with the currency’s decimal places." } };
    case "the reason must have at most 500 characters":
      return { errors: { reason: REASON_TOO_LONG } };
    case "the opening balance and date are unchanged":
      return { errors: { openingBalance: NOTHING_CHANGED } };
    case "archived accounts are read-only":
      return { message: "Archived accounts are read-only." };
    case "this account type has no opening balance to correct":
      return { message: "This account type has no opening balance to correct." };
    default:
      return { message: CORRECTION_NOT_SAVED };
  }
}
