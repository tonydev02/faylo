// PostgreSQL raises SQLSTATE 22023 for its own errors as well as for Faylo's rules. Only the sentences below, which
// Faylo's database functions raise, may reach the screen (#255). tests/database-refusals.test.mjs keeps them equal to the
// migrations.

export const COULD_NOT_SAVE = "Couldn't save. Try again.";

const ARCHIVED = "archived accounts are read-only";

export const INVESTMENT_REFUSALS: ReadonlySet<string> = new Set([
  ARCHIVED,
  "a valuation cannot be dated after today",
  "a valuation cannot be dated before the account opening date",
  "a valuation date is required",
  "a value is required",
  "an invested-so-far amount is required",
  "an invested-so-far date is required",
  "an invested-so-far date needs an amount",
  "invested so far applies only to investment accounts",
  "investment valuation account and identity are immutable",
  "the invested-so-far amount must be non-negative and use the currency precision",
  "the invested-so-far date cannot be after today",
  "valuations apply only to investment accounts",
]);

export const GOLD_REFUSALS: ReadonlySet<string> = new Set([
  ARCHIVED,
  "a gold entry cannot be dated after today",
  "a gold entry date is required",
  "a price update already exists for that date; edit it instead",
  "a price update has only a price per gram",
  "a sell has no total paid",
  "an unknown gold entry kind",
  "entries cannot be dated before the starting holding",
  "entries need a starting holding first",
  "gold entries apply only to gold accounts",
  "gold entry account, kind and identity are immutable",
  "grams must be a decimal number",
  "grams must be positive, with at most three decimal places",
  "only a price update has a price per gram",
  "selling more grams than are held on that date",
  "the price per gram must be a positive whole yen amount",
  "the starting holding cannot be deleted while other entries exist",
  "the total paid must be a whole yen amount",
  "this gold account already has a starting holding",
]);

export function knownRefusal(message: string | null | undefined, known: ReadonlySet<string>): string {
  return typeof message === "string" && known.has(message) ? message : COULD_NOT_SAVE;
}
