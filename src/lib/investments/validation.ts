// Form validation for investment valuations (#107). The database is the authority on dates, currency scale and
// ownership; this layer gives the owner a field-level message before the request is sent.
import { removeGroupingSeparators } from "../amount-input.ts";
import { AMOUNT_TOO_LARGE, amountTooLarge } from "../validation-limits.ts";

export type InvestmentValueField = "valuedOn" | "value" | "investedSoFar" | "investedSoFarOn";
export type InvestmentValueErrors = Partial<Record<InvestmentValueField, string>>;
export type InvestmentValueFormState = { message?: string; errors?: InvestmentValueErrors };

export type InvestmentValueInput = {
  valuedOn: string;
  value: string;
  investedSoFar: string | null;
};

export type InvestmentValueValidation =
  | { ok: true; value: InvestmentValueInput }
  | { ok: false; errors: InvestmentValueErrors };

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const AMOUNT_PATTERN = /^\d+(?:\.\d+)?$/;

export function isValidLocalDate(value: string): boolean {
  const match = DATE_PATTERN.exec(value);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

// The same separators as every other amount field (#195, P-003). Only outer spaces are dropped; "1,5" and "1 200" stay as
// typed, so the field's check refuses them.
export function normalizeAmountInput(value: string): string {
  return removeGroupingSeparators(value.trim());
}

export function validateInvestmentValueInput(
  fields: { valuedOn: unknown; value: unknown; investedSoFar?: unknown },
  localToday: string,
): InvestmentValueValidation {
  const errors: InvestmentValueErrors = {};

  const valuedOn = typeof fields.valuedOn === "string" ? fields.valuedOn : "";
  if (!isValidLocalDate(valuedOn)) {
    errors.valuedOn = "Enter a real calendar date.";
  } else if (valuedOn > localToday) {
    errors.valuedOn = "A value cannot be dated after today.";
  }

  const value = typeof fields.value === "string" ? normalizeAmountInput(fields.value) : "";
  if (value.length === 0) {
    errors.value = "Enter the account value.";
  } else if (!AMOUNT_PATTERN.test(value)) {
    errors.value = "Use digits only, for example 1182400.";
  } else if (amountTooLarge(value)) {
    errors.value = AMOUNT_TOO_LARGE;
  }

  const rawInvested = typeof fields.investedSoFar === "string" ? normalizeAmountInput(fields.investedSoFar) : "";
  let investedSoFar: string | null = null;
  if (rawInvested.length > 0) {
    if (!AMOUNT_PATTERN.test(rawInvested)) errors.investedSoFar = "Use digits only, for example 1000000, or leave it blank.";
    else if (amountTooLarge(rawInvested)) errors.investedSoFar = AMOUNT_TOO_LARGE;
    else investedSoFar = rawInvested;
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, value: { valuedOn, value, investedSoFar } };
}

// Invested so far, set after the first valuation (#109). Both the amount and its date are required.
export type InvestedSoFarInput = { investedSoFar: string; investedSoFarOn: string };
export type InvestedSoFarValidation =
  | { ok: true; value: InvestedSoFarInput }
  | { ok: false; errors: InvestmentValueErrors };

export function validateInvestedSoFarInput(
  fields: { investedSoFar: unknown; investedSoFarOn: unknown },
  localToday: string,
): InvestedSoFarValidation {
  const errors: InvestmentValueErrors = {};

  const rawAmount = typeof fields.investedSoFar === "string" ? normalizeAmountInput(fields.investedSoFar) : "";
  if (rawAmount.length === 0) {
    errors.investedSoFar = "Enter the amount invested so far.";
  } else if (!AMOUNT_PATTERN.test(rawAmount)) {
    errors.investedSoFar = "Use digits only, for example 1000000.";
  } else if (amountTooLarge(rawAmount)) {
    errors.investedSoFar = AMOUNT_TOO_LARGE;
  }

  const investedSoFarOn = typeof fields.investedSoFarOn === "string" ? fields.investedSoFarOn : "";
  if (!isValidLocalDate(investedSoFarOn)) {
    errors.investedSoFarOn = "Enter a real calendar date.";
  } else if (investedSoFarOn > localToday) {
    errors.investedSoFarOn = "The date cannot be after today.";
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, value: { investedSoFar: rawAmount, investedSoFarOn } };
}
