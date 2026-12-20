// Transactions period picker and period totals (#99 decision 2, #103). Picking a period is a plain GET form that sets
// the From/To filter to that period's range on the server. The totals come from the same monthly rows as the Dashboard
// Monthly summary, so the two agree for one period.
import { MonthSelect } from "@/components/dashboard/month-select";
import { formatMoney } from "@/lib/accounts/money";
import { periodOptions } from "@/lib/dashboard/period-label";
import type { MonthlyCashFlowSummary } from "@/lib/dashboard/monthly-summary";
import type { ReportingPeriod } from "@/lib/dashboard/reporting-period";

type TransactionPeriodBarProps = {
  periods: ReportingPeriod[];
  // The period the From/To filter matches, or null for a custom range.
  selected: ReportingPeriod | null;
  currentPeriodKey: string | null;
  // The filters other than the period, kept when the picker submits.
  hiddenFields: Record<string, string>;
  // The option shown when no period is selected: "All dates" without a range, "Custom dates" with one.
  emptyLabel: string;
  // Period totals for the selected period; null when no period is selected or the totals could not be loaded.
  summary: MonthlyCashFlowSummary | null;
  totalsUnavailable: boolean;
  periodLabelText: string | null;
};

function figure(amount: string | null, signed = false): string {
  if (amount === null) return "Unavailable";
  const formatted = formatMoney(amount, "JPY");
  return signed && !amount.startsWith("-") ? `+${formatted}` : formatted;
}

export function TransactionPeriodBar({ periods, selected, currentPeriodKey, emptyLabel, hiddenFields, summary, totalsUnavailable, periodLabelText }: TransactionPeriodBarProps) {
  // periods[0] is the current period; it anchors the options when no period is selected (a custom range).
  const anchor = selected ?? periods[0] ?? null;
  const options = anchor !== null && currentPeriodKey !== null ? periodOptions(periods, anchor, currentPeriodKey) : [];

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
          value={selected ? selected.periodKey.slice(0, 7) : ""}
        />
      )}
      {selected !== null && periodLabelText !== null && <p className="text-[12px] text-muted">Reporting period · {periodLabelText}</p>}
      {selected !== null && (summary !== null || totalsUnavailable) && (
        summary === null ? (
          <p className="text-[13px] text-muted" role="alert">Period totals could not be loaded. Try again.</p>
        ) : (
          <>
            <dl className="grid grid-cols-3 gap-3">
              <div className="min-w-0 border-t border-border pt-2.5"><dt className="text-[12px] text-muted">Income</dt><dd className="mt-1 truncate text-[16px] font-semibold tabular-nums text-ink">{figure(summary.income.amount)}</dd></div>
              <div className="min-w-0 border-t border-border pt-2.5"><dt className="text-[12px] text-muted">Expenses</dt><dd className="mt-1 truncate text-[16px] font-semibold tabular-nums text-peach">{figure(summary.expense.amount)}</dd></div>
              <div className="min-w-0 border-t border-border pt-2.5"><dt className="text-[12px] text-muted">Net</dt><dd className="mt-1 truncate text-[16px] font-semibold tabular-nums text-ink">{figure(summary.net.amount, true)}</dd></div>
            </dl>
            {summary.missingRateCount > 0 && <p className="text-[12px] text-muted">{summary.missingRateCount} JPY conversion{summary.missingRateCount === 1 ? " is" : "s are"} unresolved; totals cover resolved amounts only.</p>}
          </>
        )
      )}
    </section>
  );
}

