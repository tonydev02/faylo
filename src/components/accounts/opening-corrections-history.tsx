import { Amount } from "@/components/dashboard/amount-visibility";
import { formatMoney } from "@/lib/accounts/money";
import type { OpeningCorrection } from "@/lib/accounts/opening-correction";
import { formatOpeningDate } from "@/lib/accounts/presentation";
import { dateInTimezone } from "@/lib/transactions/presentation";

// The corrections under the opening facts (#285), newest first: what changed, when and why. Nothing when there are none.
export function OpeningCorrectionsHistory({ corrections, currencyCode, timezone }: {
  corrections: OpeningCorrection[] | null;
  currencyCode: string;
  timezone: string;
}) {
  if (corrections === null) return <p className="account-field-help" role="note">Corrections of the opening balance could not be loaded. Try reloading the page.</p>;
  if (corrections.length === 0) return null;
  // The same amount can be stored as 100.5 and 100.50, so the shown amounts are compared.
  const rows = corrections.map((correction) => ({
    ...correction,
    from: formatMoney(correction.oldBalance, currencyCode),
    to: formatMoney(correction.newBalance, currencyCode),
  }));
  return (
    <section aria-label="Corrections" className="opening-corrections">
      <h4>Corrections</h4>
      <ul>
        {rows.map((correction) => (
          <li key={correction.id}>
            {correction.from !== correction.to && (
              <strong className="tabular-nums">Opening balance from <Amount>{correction.from}</Amount> to <Amount>{correction.to}</Amount></strong>
            )}
            {correction.oldDate !== correction.newDate && (
              <strong>Opening date from {formatOpeningDate(correction.oldDate)} to {formatOpeningDate(correction.newDate)}</strong>
            )}
            <span>{formatOpeningDate(dateInTimezone(new Date(correction.correctedAt), timezone))} · by owner</span>
            {correction.reason && <span>{correction.reason}</span>}
          </li>
        ))}
      </ul>
    </section>
  );
}
