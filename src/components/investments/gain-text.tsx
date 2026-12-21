import { Amount } from "@/components/dashboard/amount-visibility";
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
export function InspectorGainValue({ gain }: { gain: GainAmount }) {
  const { text, tone } = gainPresentation(gain);
  return <span className={toneClass(tone)}>{text}</span>;
}
