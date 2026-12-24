// Transactions period picker and period totals (#99 decision 2, #103, #131). Picking a period is a plain GET form that sets
// the From/To filter to that period's range on the server. The totals come from the same monthly rows as the Dashboard
// Monthly summary, so the two agree for one period. The totals are three cards: Income, Expenses and Net.
import Link from "next/link";
import { MonthSelect } from "@/components/dashboard/month-select";
import { periodOptions } from "@/lib/dashboard/period-label";
import { periodTotalsDisplay, type CoverageStatus, type PeriodSides } from "@/lib/dashboard/period-totals";
import type { MonthlyCashFlowSummary } from "@/lib/dashboard/monthly-summary";
import type { ReportingPeriod } from "@/lib/dashboard/reporting-period";

export type PeriodTotalsInput = { summary: MonthlyCashFlowSummary; coverageStatus: CoverageStatus; sides: PeriodSides };

// The period picker: a GET form on the Transactions page. The empty option is "All dates" or "Custom dates".
export function TransactionPeriodPicker({
  periods,
  selected,
  currentPeriodKey,
  emptyLabel,
  hiddenFields,
}: {
  periods: ReportingPeriod[];
  // The period the From/To filter matches, or null for a custom range or no range.
  selected: ReportingPeriod | null;
  currentPeriodKey: string | null;
  // The filters other than the period, kept when the picker submits.
  hiddenFields: Record<string, string>;
  emptyLabel: string;
}) {
  // periods[0] is the current period; it anchors the options when no period is selected (a custom range).
  const anchor = selected ?? periods[0] ?? null;
  const options = anchor !== null && currentPeriodKey !== null ? periodOptions(periods, anchor, currentPeriodKey) : [];
  if (options.length === 0) return null;
  return (
    <div className="tx-period">
      <MonthSelect
        action="/transactions"
        emptyOption={emptyLabel}
        hiddenFields={hiddenFields}
        id="transaction-period"
        ignoreDraft
        label="Reporting period"
        name="period"
        options={options}
        resetOnCancel
        value={selected ? selected.periodKey.slice(0, 7) : ""}
      />
    </div>
  );
}

function missingFoot(count: number): string {
  return `${count} ${count === 1 ? "rate missing" : "rates missing"}`;
}

// The Income, Expenses and Net cards and the notes under them. Net links to the Missing JPY filter while any rate is missing.
export function TransactionPeriodTotals({
  selected,
  totals,
  totalsUnavailable,
  filterNote,
  missingHref,
}: {
  selected: ReportingPeriod | null;
  totals: PeriodTotalsInput | null;
  totalsUnavailable: boolean;
  // The period-wide note, shown only when the list also filters (see periodTotalsFilterNote).
  filterNote: string | null;
  // The list's Missing JPY conversion filter, with the same range.
  missingHref: string;
}) {
  if (selected === null) return null;
  if (totals === null) {
    return totalsUnavailable ? <p className="tx-summary-empty" data-tone="muted" role="alert">Period totals could not be loaded. Try again.</p> : null;
  }
  const display = periodTotalsDisplay(totals.summary, totals.coverageStatus, totals.sides);
  if (display.kind === "empty") {
    return <p className="tx-summary-empty" data-tone={display.message === "Insufficient tracking history." ? "muted" : "ink"}>{display.message}</p>;
  }
  const netNegative = display.net.text.startsWith("−");
  return (
    <>
      <section aria-label="Period totals" className="tx-summary" id="summary">
        <article className="tx-stat" id="card-income">
          <p className="tx-stat-label">Income</p>
          <p className={`tx-stat-value num${display.income.missing === 0 ? " is-income" : ""}`} id="v-income">
            {display.income.atLeast && <span className="tx-lead">At least </span>}{display.income.text}
          </p>
          <p className="tx-stat-foot" id="f-income">
            {display.income.posted} posted{display.income.missing > 0 && <> · <span className="tx-amber">{missingFoot(display.income.missing)}</span></>}
          </p>
        </article>
        <article className="tx-stat" id="card-expense">
          <p className="tx-stat-label">Expenses</p>
          <p className="tx-stat-value num" id="v-expense">
            {display.expense.atLeast && <span className="tx-lead">At least </span>}{display.expense.text}
          </p>
          <p className="tx-stat-foot" id="f-expense">
            {display.expense.posted} posted{display.expense.missing > 0 && <> · <span className="tx-amber">{missingFoot(display.expense.missing)}</span></>}
          </p>
        </article>
        <article className="tx-stat" id="card-net">
          <p className="tx-stat-label">Net</p>
          <p className={`tx-stat-value num${display.net.text === "—" ? " is-muted" : netNegative ? "" : " is-income"}`} id="v-net">{display.net.text}</p>
          <p className="tx-stat-foot" id="f-net">
            {display.net.missing > 0 && <Link className="tx-stat-link tx-amber" data-confirm-discard="true" href={missingHref} scroll={false}>{missingFoot(display.net.missing)}</Link>}
          </p>
        </article>
      </section>
      <p className="tx-summary-note">
        Excludes transfers, card settlements and balance adjustments.{filterNote !== null && ` ${filterNote}.`}
      </p>
      {display.markers.length > 0 && <p className="tx-summary-note">{display.markers.join(" ")}</p>}
    </>
  );
}
