// Form validation for gold entries (#110). The database is the authority on dates, grams, ownership and oversell; this
// layer gives the owner a field-level message before the request is sent. Money and grams stay as exact text.
import { isValidLocalDate, normalizeAmountInput } from "../investments/validation.ts";
import { AMOUNT_TOO_LARGE, amountTooLarge } from "../validation-limits.ts";
import { parseGramsToMilligrams, type GoldEntryKind } from "./ledger.ts";

export const GOLD_ENTRY_KINDS = ["starting", "buy", "sell", "price"] as const;
export type GoldEntryField = "occurredOn" | "grams" | "pricePerGram" | "totalPaid";
export type GoldEntryErrors = Partial<Record<GoldEntryField, string>>;
export type GoldEntryFormState = { message?: string; errors?: GoldEntryErrors };

export type GoldEntryInput = {
  kind: GoldEntryKind;
  occurredOn: string;
  grams: string | null;
  pricePerGram: string | null;
  totalPaid: string | null;
};

export type GoldEntryValidation =
  | { ok: true; value: GoldEntryInput }
  | { ok: false; errors: GoldEntryErrors };

const GRAMS_SHAPE = /^[0-9]+(?:\.[0-9]+)?$/;
const WHOLE_YEN = /^[0-9]+$/;
const TOO_MANY_GRAM_DECIMALS = /\.[0-9]{4,}$/;

export function validateGoldEntryInput(
  fields: { kind: unknown; occurredOn: unknown; grams?: unknown; pricePerGram?: unknown; totalPaid?: unknown },
  localToday: string,
): GoldEntryValidation {
  const errors: GoldEntryErrors = {};
  const kind = GOLD_ENTRY_KINDS.find((candidate) => candidate === fields.kind);
  if (!kind) return { ok: false, errors: { occurredOn: "Choose an entry type." } };

  const occurredOn = typeof fields.occurredOn === "string" ? fields.occurredOn : "";
  if (!isValidLocalDate(occurredOn)) {
    errors.occurredOn = "Enter a real calendar date.";
  } else if (occurredOn > localToday) {
    errors.occurredOn = "An entry cannot be dated after today.";
  }

  let grams: string | null = null;
  let pricePerGram: string | null = null;
  let totalPaid: string | null = null;

  if (kind === "price") {
    const price = typeof fields.pricePerGram === "string" ? normalizeAmountInput(fields.pricePerGram) : "";
    if (price.length === 0) {
      errors.pricePerGram = "Enter the price per gram in yen.";
    } else if (!WHOLE_YEN.test(price) || BigInt(price) <= BigInt(0)) {
      errors.pricePerGram = "Use whole yen above zero, for example 14850.";
    } else if (amountTooLarge(price)) {
      errors.pricePerGram = AMOUNT_TOO_LARGE;
    } else {
      pricePerGram = price;
    }
  } else {
    const rawGrams = typeof fields.grams === "string" ? fields.grams.trim() : "";
    if (rawGrams.length === 0) {
      errors.grams = "Enter the grams.";
    } else if (!GRAMS_SHAPE.test(rawGrams)) {
      errors.grams = "Use digits and a decimal point, for example 12.5.";
    } else if (amountTooLarge(rawGrams)) {
      errors.grams = AMOUNT_TOO_LARGE;
    } else if (TOO_MANY_GRAM_DECIMALS.test(rawGrams)) {
      errors.grams = "Use at most three decimal places for grams.";
    } else if (parseGramsToMilligrams(rawGrams) === BigInt(0)) {
      errors.grams = "Enter grams above zero.";
    } else {
      grams = rawGrams;
    }

    if (kind !== "sell") {
      const rawPaid = typeof fields.totalPaid === "string" ? normalizeAmountInput(fields.totalPaid) : "";
      if (rawPaid.length > 0) {
        if (!WHOLE_YEN.test(rawPaid)) errors.totalPaid = "Use whole yen, for example 290000, or leave it blank.";
        else if (amountTooLarge(rawPaid)) errors.totalPaid = AMOUNT_TOO_LARGE;
        else totalPaid = rawPaid;
      }
    }
  }

  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, value: { kind, occurredOn, grams, pricePerGram, totalPaid } };
}
