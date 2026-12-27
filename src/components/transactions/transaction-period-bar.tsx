// Transactions period control and period totals (#99 decision 2, #103, #131, #196). The control sets the period (?period=),
// and All dates or a custom From/To range is the empty state. The totals come from the same monthly rows as the Dashboard
// Monthly summary, so the two agree for one period. The totals are three cards: Income, Expenses and Net.
import Link from "next/link";
import { PeriodControl } from "@/components/period-control";
import { periodTotalsDisplay, type CoverageStatus, type PeriodSides } from "@/lib/dashboard/period-totals";
import { RATE_MISSING, RATE_PENDING } from "@/lib/missing-rate-labels";
import type { MonthlyCashFlowSummary } from "@/lib/dashboard/monthly-summary";
import type { ReportingPeriod } from "@/lib/dashboard/reporting-period";

export type PeriodTotalsInput = { summary: MonthlyCashFlowSummary; coverageStatus: CoverageStatus; sides: PeriodSides };

// The period control on the Transactions title row (#209, right-aligned). Its panel offers All dates; a custom From/To range
// reads Custom dates. It is the title row's flex item itself, so the title row lays it out as it does on the Dashboard.
export function TransactionPeriodPicker({
  selected,
  currentPeriodKey,
  earliestKey,
  customRange,
  hiddenFields,
  periodStartDay,
}: {
  // The period the From/To filter matches, or null for a custom range or no range.
  selected: ReportingPeriod | null;
  currentPeriodKey: string | null;
  earliestKey: string | null;
  customRange: boolean;
  // The filters other than the period and the range, kept when the period changes.
  hiddenFields: Record<string, string>;
  // The owner's period start day for the control's note (#196); null when unknown.
  periodStartDay: number | null;
}) {
  if (currentPeriodKey === null) return null;
  return (
    <PeriodControl
      align="end"
      allDates
      currentKey={currentPeriodKey}
      futureMonths="open"
      customRange={customRange}
      earliestKey={earliestKey ?? currentPeriodKey}
      keptParams={hiddenFields}
      param="period"
      pathname="/transactions"
      periodStartDay={periodStartDay}
      selectedBounds={selected}
      selectedKey={selected?.periodKey ?? null}
    />
  );
}

function missingFoot(count: number, upcoming: boolean): string {
  const word = upcoming ? "pending" : "missing";
  return `${count} ${count === 1 ? "rate" : "rates"} ${word}`;
}

// The Income, Expenses and Net cards and the notes under them. Net links to the Missing JPY filter while any rate is missing.
export function TransactionPeriodTotals({
  selected,
  totals,
  totalsUnavailable,
  filterNote,
  missingHref,
  upcoming,
}: {
  selected: ReportingPeriod | null;
  totals: PeriodTotalsInput | null;
  totalsUnavailable: boolean;
  // The period-wide note, shown only when the list also filters (see periodTotalsFilterNote).
  filterNote: string | null;
  // The list's Missing JPY conversion filter, with the same range.
  missingHref: string;
  // A future period (#231): counts read "upcoming" and rates "pending", with nothing to open yet.
  upcoming: boolean;
}) {
  if (selected === null) return null;
  if (totals === null) {
    return totalsUnavailable ? <p className="tx-summary-empty" data-tone="muted" role="alert">Period totals could not be loaded. Try again.</p> : null;
  }
  const display = periodTotalsDisplay(totals.summary, totals.coverageStatus, totals.sides, upcoming);
  if (display.kind === "empty") {
    return <p className="tx-summary-empty" data-tone={display.message === "Insufficient tracking history." ? "muted" : "ink"}>{display.message}</p>;
  }
  const netNegative = display.net.text.startsWith("−");
  return (
    <>
      <section aria-label="Period totals" className="tx-summary" id="summary">
        <article className="tx-stat" id="card-income">
          <p className="tx-stat-label">Income</p>
          <p className={`tx-stat-value num${display.income.missing === 0 ? " is-income" : ""}${display.income.text === RATE_MISSING || display.income.text === RATE_PENDING ? " is-missing" : ""}`} id="v-income">
            {display.income.atLeast && <span className="tx-lead">At least </span>}{display.income.text}
          </p>
          <p className="tx-stat-foot" id="f-income">
            {display.income.posted} {upcoming ? "upcoming" : "posted"}{display.income.missing > 0 && <> · <span className="tx-amber">{missingFoot(display.income.missing, upcoming)}</span></>}
          </p>
        </article>
        <article className="tx-stat" id="card-expense">
          <p className="tx-stat-label">Expenses</p>
          <p className={`tx-stat-value num${display.expense.text === RATE_MISSING || display.expense.text === RATE_PENDING ? " is-missing" : ""}`} id="v-expense">
            {display.expense.atLeast && <span className="tx-lead">At least </span>}{display.expense.text}
          </p>
          <p className="tx-stat-foot" id="f-expense">
            {display.expense.posted} {upcoming ? "upcoming" : "posted"}{display.expense.missing > 0 && <> · <span className="tx-amber">{missingFoot(display.expense.missing, upcoming)}</span></>}
          </p>
        </article>
        <article className="tx-stat" id="card-net">
          <p className="tx-stat-label">Net</p>
          <p className={`tx-stat-value num${display.net.text === "—" ? " is-muted" : netNegative ? "" : " is-income"}`} id="v-net">{display.net.text}</p>
          <p className="tx-stat-foot" id="f-net">
            {display.net.missing > 0 && (upcoming ? <span className="tx-amber">{missingFoot(display.net.missing, true)}</span> : <Link className="tx-stat-link tx-amber" data-confirm-discard="true" href={missingHref} scroll={false}>{missingFoot(display.net.missing, false)}</Link>)}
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
