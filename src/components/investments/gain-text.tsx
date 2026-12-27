import Link from "next/link";
import { Amount } from "@/components/dashboard/amount-visibility";
import { GOLD_ADD_PRICE_LABEL } from "@/lib/gold/summary";
import { gainPresentation, type GainTone } from "@/lib/investments/gain-presentation";
import type { GainAmount } from "@/lib/investments/gain";

function toneClass(tone: GainTone): string {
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
// Its amount goes through Amount too, so the amount-visibility toggle hides it on Accounts (#135).
export function InspectorGainValue({ gain }: { gain: GainAmount }) {
  const { text, tone } = gainPresentation(gain);
  return <Amount className={toneClass(tone)}>{text}</Amount>;
}

// The gold gain's link under a value with an unknown cost (#111). It goes to the entry that needs a total paid.
export function AddPriceGainLine({ href }: { href: string }) {
  return (
    <span className="gain-line">
      <Link className="gold-add-price-link" href={href} scroll={false}>{GOLD_ADD_PRICE_LABEL}</Link>
    </span>
  );
}
