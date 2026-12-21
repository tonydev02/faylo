import { Amount } from "@/components/dashboard/amount-visibility";
import type { GainAmount } from "@/lib/investments/gain";
import { formatMoney } from "@/lib/accounts/money";
import { formatSignedAmount } from "@/lib/transactions/presentation";

// Gain and loss text (#109). The "+" and the "−" (U+2212) carry the sign, so colour never carries it alone. Gain is shown
// in JPY only, and the amount and percentage are both signed.
export function gainPresentation(gain: GainAmount): { text: string; tone: "gain" | "loss" | "flat" } {
  const amount = BigInt(gain.amount);
  if (amount === BigInt(0)) return { text: `${formatMoney("0", "JPY")} · ${gain.percent}%`, tone: "flat" };
  const negative = amount < BigInt(0);
  const percent = `${negative ? "−" : "+"}${gain.percent.replace(/^-/, "")}%`;
  return {
    text: `${formatSignedAmount(gain.amount, "JPY")} · ${percent}`,
    tone: negative ? "loss" : "gain",
  };
}

function toneClass(tone: "gain" | "loss" | "flat"): string {
  return tone === "loss" ? "gain is-loss" : tone === "flat" ? "gain is-flat" : "gain";
}

// The Dashboard line under an account value. Its amount goes through Amount, so the amount-visibility toggle hides it.
export function DashboardGainLine({ gain }: { gain: GainAmount }) {
  const { text, tone } = gainPresentation(gain);
  return (
    <span className="gain-line">
      <span className="gain-label">Gain</span>{" "}
      <Amount className={toneClass(tone)}>{text}</Amount>
    </span>
  );
}

// The gain value on the Accounts inspector. The "Gain" label is the row's term, so it is rendered by the caller.
export function InspectorGainValue({ gain }: { gain: GainAmount }) {
  const { text, tone } = gainPresentation(gain);
  return <span className={toneClass(tone)}>{text}</span>;
}
