// Transactions period picker and period totals (#99 decision 2, #103). Picking a period is a plain GET form that sets
// the From/To filter to that period's range on the server. The totals come from the same monthly rows as the Dashboard
// Monthly summary, with the same wording, so the two agree for one period.
import { MonthSelect } from "@/components/dashboard/month-select";
import { periodOptions } from "@/lib/dashboard/period-label";
import { periodTotalsDisplay, type CoverageStatus } from "@/lib/dashboard/period-totals";
import type { MonthlyCashFlowSummary } from "@/lib/dashboard/monthly-summary";
import type { ReportingPeriod } from "@/lib/dashboard/reporting-period";

export type PeriodTotalsInput = { summary: MonthlyCashFlowSummary; coverageStatus: CoverageStatus };

type TransactionPeriodBarProps = {
  periods: ReportingPeriod[];
  // The period the From/To filter matches, or null for a custom range or no range.
  selected: ReportingPeriod | null;
  currentPeriodKey: string | null;
  // The filters other than the period, kept when the picker submits.
  hiddenFields: Record<string, string>;
  // The empty option: "All dates" or "Custom dates" (see transactionPeriodEmptyLabel).
  emptyLabel: string;
  // Totals for the selected period; null when unavailable or no period is selected.
  totals: PeriodTotalsInput | null;
  totalsUnavailable: boolean;
  periodLabelText: string | null;
  // Shown when the list filters by more than the period's range (the totals are period-wide).
  filterNote: string | null;
};

const FIGURE_CLASS = "mt-1 truncate text-[16px] font-semibold tabular-nums";

export function TransactionPeriodBar({
  periods,
  selected,
  currentPeriodKey,
  emptyLabel,
  hiddenFields,
  totals,
  totalsUnavailable,
  periodLabelText,
  filterNote,
}: TransactionPeriodBarProps) {
  // periods[0] is the current period; it anchors the options when no period is selected (a custom range).
  const anchor = selected ?? periods[0] ?? null;
  const options = anchor !== null && currentPeriodKey !== null ? periodOptions(periods, anchor, currentPeriodKey) : [];
  const display = totals === null ? null : periodTotalsDisplay(totals.summary, totals.coverageStatus);

  return (
    <section aria-label="Reporting period totals" className="flex flex-col gap-3 border-b border-border px-4 pb-4 pt-3">
      {options.length > 0 && (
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
      )}
      {selected !== null && periodLabelText !== null && <p className="text-[12px] text-muted">Reporting period · {periodLabelText}</p>}
      {selected !== null && (display !== null || totalsUnavailable) && (
        display === null ? (
          <p className="text-[13px] text-muted" role="alert">Period totals could not be loaded. Try again.</p>
        ) : display.kind === "empty" ? (
          <p className={display.message === "Insufficient tracking history." ? "text-[14px] font-medium text-ink" : "text-[13px] text-muted"}>{display.message}</p>
        ) : (
          <>
            <dl className="grid grid-cols-3 gap-3">
              <div className="min-w-0 border-t border-border pt-2.5"><dt className="text-[12px] text-muted">Income</dt><dd className={`${FIGURE_CLASS} text-ink`}>{display.income}</dd></div>
              <div className="min-w-0 border-t border-border pt-2.5"><dt className="text-[12px] text-muted">Expenses</dt><dd className={`${FIGURE_CLASS} text-peach`}>{display.expense}</dd></div>
              <div className="min-w-0 border-t border-border pt-2.5"><dt className="text-[12px] text-muted">Net</dt><dd className={`${FIGURE_CLASS} text-ink`}>{display.net}</dd></div>
            </dl>
            {display.markers.length > 0 && <p className="flex flex-wrap gap-x-4 text-[12px] font-medium text-amber">{display.markers.map((marker) => <span key={marker}>{marker}</span>)}</p>}
          </>
        )
      )}
      {selected !== null && display !== null && filterNote !== null && <p className="text-[12px] text-muted">{filterNote}</p>}
    </section>
  );
}
