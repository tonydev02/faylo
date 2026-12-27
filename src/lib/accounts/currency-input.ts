// The amount input's rules for an account currency (#137). Pure: no DOM or React. The decimals come from the currency code,
// so a decimal currency takes two places and a whole-unit currency takes none; the prefix and the label are the code's own.
import { currencyAffixes, currencyFractionDigits } from "./money.ts";

export type AmountInputRule = {
  code: string;
  fractionDigits: number;
  // The currency's symbol shown before the amount, from the code ("$" for USD, "¥" for JPY).
  prefix: string;
  // A whole-unit currency has no decimal point, so its keyboard shows digits only.
  inputMode: "numeric" | "decimal";
  label: string;
  help: string;
};

// Null for a code the app does not support, so a caller shows no rule rather than a guessed one.
export function amountInputRule(code: string): AmountInputRule | null {
  const fractionDigits = currencyFractionDigits(code);
  if (fractionDigits === null) return null;
  return {
    code,
    fractionDigits,
    prefix: currencyAffixes(code, fractionDigits).prefix.trim(),
    inputMode: fractionDigits === 0 ? "numeric" : "decimal",
    label: `Opening balance (${code})`,
    help: fractionDigits === 0
      ? `${code} uses whole units, with no decimal places.`
      : `${code} allows up to ${fractionDigits} decimal places.`,
  };
}
