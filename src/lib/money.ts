import { currencyFractionDigits } from "./accounts/money.ts";

// Exact money arithmetic on decimal strings, shared by the Dashboard and Tracked Assets (#61). Amounts are summed in
// minor units so no binary floating point is involved. Neutral: no dashboard or presentation imports.

export type CurrencyAmount = { currencyCode: string; amount: string };

const DECIMAL_AMOUNT = /^(-?)(0|[1-9][0-9]*)(?:\.([0-9]+))?$/;

export function amountToMinorUnits(amount: string, currencyCode: string): bigint {
  const fractionDigits = currencyFractionDigits(currencyCode);
  const match = DECIMAL_AMOUNT.exec(amount);
  if (fractionDigits === null || !match) throw new Error("Cannot aggregate an invalid currency amount.");

  const [, sign, whole, fraction = ""] = match;
  const retainedFraction = fraction.slice(0, fractionDigits);
  if (/[1-9]/.test(fraction.slice(fractionDigits))) throw new Error("Amount exceeds its currency precision.");
  const scale = BigInt(10) ** BigInt(fractionDigits);
  const minor = BigInt(whole) * scale + BigInt(retainedFraction.padEnd(fractionDigits, "0") || "0");
  return sign === "-" && minor !== BigInt(0) ? -minor : minor;
}

export function minorUnitsToAmount(minor: bigint, currencyCode: string): string {
  const fractionDigits = currencyFractionDigits(currencyCode);
  if (fractionDigits === null) throw new Error("Cannot format an invalid currency amount.");
  const negative = minor < BigInt(0);
  const absolute = negative ? -minor : minor;
  const scale = BigInt(10) ** BigInt(fractionDigits);
  const whole = absolute / scale;
  const fraction = absolute % scale;
  const decimal = fractionDigits === 0 ? "" : `.${fraction.toString().padStart(fractionDigits, "0")}`;
  return `${negative ? "-" : ""}${whole}${decimal}`;
}

export function addMoney(left: string, right: string, currencyCode: string): string {
  return minorUnitsToAmount(
    amountToMinorUnits(left, currencyCode) + amountToMinorUnits(right, currencyCode),
    currencyCode,
  );
}

export function subtractMoney(left: string, right: string, currencyCode: string): string {
  return minorUnitsToAmount(
    amountToMinorUnits(left, currencyCode) - amountToMinorUnits(right, currencyCode),
    currencyCode,
  );
}

export function sumByCurrency(amounts: readonly CurrencyAmount[]): CurrencyAmount[] {
  const totals = new Map<string, bigint>();
  for (const entry of amounts) {
    if (!/^[A-Z]{3}$/.test(entry.currencyCode)) throw new Error("Cannot aggregate an invalid currency code.");
    const total = (totals.get(entry.currencyCode) ?? BigInt(0)) + amountToMinorUnits(entry.amount, entry.currencyCode);
    totals.set(entry.currencyCode, total);
  }
  return [...totals]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([currencyCode, minor]) => ({ currencyCode, amount: minorUnitsToAmount(minor, currencyCode) }));
}
