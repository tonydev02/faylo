import Link from "next/link";
import { CashFlowChart } from "@/components/dashboard/cash-flow-chart";
import { Amount } from "@/components/dashboard/amount-visibility";
import { formatMoney } from "@/lib/accounts/money";
import {
  buildDailyCashFlow,
  dayUnresolvedNote,
  rateMissingLabel,
  runningIncompleteNote,
  type CashFlowSeriesValue,
  type CashFlowTotal,
  type DailyCashFlowRow,
} from "@/lib/dashboard/cash-flow";
import { formatShortDate, periodLabel, periodRangeText } from "@/lib/dashboard/period-label";
import type { ReportingPeriod } from "@/lib/dashboard/reporting-period";

// Cash flow card (R1.2, #66; reporting periods #101): running income and expenses for the selected reporting period,
// from the stored JPY snapshots. The x-axis covers the period; running totals stop at today. No currency picker, no
// forecast. The details table is the text alternative to the chart.

const CARD = "flex h-full min-w-0 flex-col rounded-[12px] border border-border bg-surface p-4 sm:p-6";
const TITLE = "text-[19px] font-semibold leading-tight tracking-[-0.025em] text-ink";
const EMPTY_BOX = "rounded-[10px] border border-dashed border-border px-4 py-5 text-[13px] leading-5 text-muted";
const ACTION_LINK = "font-medium text-mint underline underline-offset-4";

function rateCountText(count: number): string {
  return `${rateMissingLabel(count)} · excluded`;
}

// The resolved running figure is always shown; incomplete totals and unresolved days carry a note beneath it.
function TableCell({ value }: { value: CashFlowSeriesValue }) {
  const incomplete = runningIncompleteNote(value);
  const dayNote = dayUnresolvedNote(value);
  return (
    <>
      <span className="block">
        {value.runningJpy === null
          ? <><span aria-hidden="true">—</span><span className="sr-only">Rate missing: no converted amount yet</span></>
          : <Amount>{formatMoney(value.runningJpy, "JPY")}</Amount>}
      </span>
      {incomplete && <span className="block text-[11px] leading-4 text-amber">{incomplete}</span>}
      {dayNote && <span className="block text-[11px] leading-4 text-amber">{dayNote}</span>}
    </>
  );
}

// Key for the chart's unresolved ring and the dashed incomplete segments. Shown only when a conversion is missing.
function ChartKey() {
  return (
    <div className="flex flex-wrap gap-x-5 gap-y-1 text-[12px] text-muted">
      <span className="inline-flex items-center gap-2">
        <svg aria-hidden="true" className="size-3.5 shrink-0" viewBox="0 0 14 14"><circle cx="7" cy="7" fill="var(--color-surface)" r="5" stroke="var(--color-amber)" strokeWidth="1.8" /></svg>
        Rate missing
      </span>
      <span className="inline-flex items-center gap-2">
        <svg aria-hidden="true" className="h-2 w-6 shrink-0" viewBox="0 0 24 8"><line stroke="var(--color-mist)" strokeDasharray="5 4" strokeWidth="2.4" x1="0" x2="24" y1="4" y2="4" /></svg>
        Running total incomplete
      </span>
    </div>
  );
}

function MonthTotal({ color, divided, label, total }: { color: string; divided: boolean; label: string; total: CashFlowTotal }) {
  return (
    <div className={`min-w-0 ${divided ? "border-l border-border pl-4" : ""}`}>
      <dt className="flex items-center gap-2 text-[13px] text-mist">
        <span aria-hidden="true" className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: color }} />
        {label}
      </dt>
      <dd className="mt-1 whitespace-nowrap text-[20px] font-medium tabular-nums text-ink sm:text-[24px]">
        {total.resolvedJpy === null
          ? <><span aria-hidden="true">—</span><span className="sr-only">{rateMissingLabel(total.unresolvedCount)}</span></>
          : <Amount>{formatMoney(total.resolvedJpy, "JPY")}</Amount>}
      </dd>
      {total.unresolvedCount > 0 && <dd className="mt-1 text-[12px] text-amber">{rateCountText(total.unresolvedCount)}</dd>}
    </div>
  );
}

export function CashFlowCard({
  currentPeriodKey,
  dailyRows,
  period,
  today,
}: {
  currentPeriodKey: string | null;
  dailyRows: DailyCashFlowRow[] | null;
  period: ReportingPeriod | null;
  today: string;
}) {
  const heading = <h2 className={TITLE} id="cash-flow-title">Cash flow</h2>;
  if (dailyRows === null || period === null || currentPeriodKey === null) {
    return (
      <section aria-labelledby="cash-flow-title" className={CARD}>
        {heading}
        <p className="account-form-message mt-5" role="alert">Cash flow is unavailable. Try reloading the Dashboard.</p>
      </section>
    );
  }

  const series = buildDailyCashFlow({ startOn: period.startOn, endOn: period.endOn, today, rows: dailyRows });
  const name = periodLabel(period, currentPeriodKey);
  if (series.isEmpty) {
    return (
      <section aria-labelledby="cash-flow-title" className={CARD}>
        {heading}
        <div className={`mt-4 ${EMPTY_BOX}`}>
          No posted income or spending this period. <Link className={ACTION_LINK} href="/transactions/new">Add transaction</Link>
        </div>
      </section>
    );
  }

  const todayIndex = series.days.findIndex((day) => day.isToday);
  // The footer names the reported days: the period start through today, or through the end once completed.
  const reportedEnd = today < period.endOn ? today : period.endOn;

  return (
    <section aria-labelledby="cash-flow-title" className={`${CARD} gap-4`}>
      {heading}
      <dl className="grid grid-cols-2 gap-4">
        <MonthTotal color="var(--color-mint)" divided={false} label="Income" total={series.income} />
        <MonthTotal color="var(--color-peach)" divided label="Expenses" total={series.expense} />
      </dl>
      <div className="min-w-0">
        <CashFlowChart days={series.days} periodDays={series.periodDays} periodEndOn={period.endOn} periodName={name} periodStartOn={period.startOn} todayIndex={todayIndex >= 0 ? todayIndex : null} />
      </div>
      {series.income.unresolvedCount + series.expense.unresolvedCount > 0 && <ChartKey />}
      <details className="text-[12px] leading-5 text-muted">
        <summary className="inline-flex min-h-11 cursor-pointer items-center font-medium text-mint underline underline-offset-4">Read daily running totals</summary>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full min-w-[300px] text-left tabular-nums">
            <caption className="sr-only">Running income and expenses in JPY by day, {name}</caption>
            <thead>
              <tr className="border-b border-border text-[11px] uppercase tracking-[0.08em]">
                <th className="py-2 pr-3 font-medium" scope="col">Day</th>
                <th className="py-2 pr-3 font-medium" scope="col">Income to date</th>
                <th className="py-2 font-medium" scope="col">Expenses to date</th>
              </tr>
            </thead>
            <tbody>
              {series.days.map((day) => (
                <tr className="border-b border-border/60" key={day.date}>
                  <th className="py-1.5 pr-3 text-left font-normal text-ink" scope="row">{formatShortDate(day.date)}{day.isToday ? " · today" : ""}</th>
                  <td className="py-1.5 pr-3 text-ink"><TableCell value={day.income} /></td>
                  <td className="py-1.5 text-ink"><TableCell value={day.expense} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
      <p className="mt-auto border-t border-border pt-3 text-[12px] text-muted">{periodRangeText(period.startOn, reportedEnd)} · running totals in JPY</p>
    </section>
  );
}
