import { formatMoney } from "../accounts/money.ts";
import type { GainAmount } from "./gain.ts";

// Gain and loss text (#109). Pure: no React. The "+" and the "−" (U+2212) carry the sign, so colour never carries it alone.
// The percentage sign follows the gain's sign, even when the magnitude truncates to 0.00. A zero gain has no sign.
export type GainTone = "gain" | "loss" | "flat";

function signOf(amount: string): { negative: boolean; magnitude: string } {
  const negative = amount.startsWith("-");
  return { negative, magnitude: negative ? amount.slice(1) : amount };
}

export function gainPresentation(gain: GainAmount): { text: string; tone: GainTone } {
  const { negative, magnitude } = signOf(gain.amount);
  const zero = !/[1-9]/.test(magnitude);
  const sign = zero ? "" : negative ? "−" : "+";
  const native = `${sign}${formatMoney(magnitude, gain.currencyCode)}`;
  const text = `${native} · ${sign}${gain.percent}%`;
  const reference = gain.currencyCode !== "JPY" && gain.jpyAmount !== null ? ` · ≈ ${jpyReference(gain.jpyAmount)}` : "";
  return { text: `${text}${reference}`, tone: zero ? "flat" : negative ? "loss" : "gain" };
}

function jpyReference(jpyAmount: string): string {
  const { negative, magnitude } = signOf(jpyAmount);
  if (!/[1-9]/.test(magnitude)) return formatMoney("0", "JPY");
  return `${negative ? "−" : "+"}${formatMoney(magnitude, "JPY")}`;
}
