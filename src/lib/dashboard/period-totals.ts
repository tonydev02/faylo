// Period totals shared by the Dashboard Monthly summary and the Transactions period totals (#103), so both read the
// same figures and wording for one period. Pure: the rows come from monthly_dashboard_totals.
import { formatMoney } from "../accounts/money.ts";
import { formatSignedAmount } from "../transactions/presentation.ts";
import { summarizeMonthlyCashFlow, type MonthlyCashFlowSummary, type MonthlyKindJpyTotals } from "./monthly-summary.ts";
import type { MonthlyDashboardTotal } from "./repository.ts";

export type CoverageStatus = MonthlyDashboardTotal["coverageStatus"];

export type MonthSummary = {
  coverageStatus: CoverageStatus;
  comparableToPrevious: boolean;
  resolvedJpyTotal: string | null;
  unresolvedTransactionCount: number;
  includedTransactionCount: number;
  asOf: string;
};

export function rowsForMonth(totals: MonthlyDashboardTotal[], periodKey: string, kind: "income" | "expense"): MonthlyDashboardTotal[] {
  return totals.filter((row) => row.monthStart === periodKey && row.kind === kind);
}

export function summarizeMonth(rows: MonthlyDashboardTotal[]): MonthSummary | null {
  const first = rows[0];
  if (!first) return null;
  return {
    coverageStatus: first.coverageStatus,
    comparableToPrevious: rows.every((row) => row.comparableToPrevious),
    resolvedJpyTotal: first.resolvedJpyTotal,
    unresolvedTransactionCount: first.unresolvedTransactionCount,
    includedTransactionCount: first.includedTransactionCount,
    asOf: first.asOf,
  };
}

export function kindJpyTotals(summary: MonthSummary | null): MonthlyKindJpyTotals {
  return {
    resolvedJpyTotal: summary?.resolvedJpyTotal ?? null,
    includedCount: summary?.includedTransactionCount ?? 0,
    unresolvedCount: summary?.unresolvedTransactionCount ?? 0,
  };
}

// The Monthly summary figures for one period, read from the same rows the Dashboard card reads. The coverage follows the
// Dashboard too: the expense rows when present, else the income rows.
export function periodCashFlow(totals: MonthlyDashboardTotal[], periodKey: string): {
  income: MonthSummary | null;
  expense: MonthSummary | null;
  summary: MonthlyCashFlowSummary;
  coverageStatus: CoverageStatus;
} {
  const income = summarizeMonth(rowsForMonth(totals, periodKey, "income"));
  const expense = summarizeMonth(rowsForMonth(totals, periodKey, "expense"));
  return {
    income,
    expense,
    summary: summarizeMonthlyCashFlow(kindJpyTotals(income), kindJpyTotals(expense)),
    coverageStatus: (expense ?? income)?.coverageStatus ?? "fully_tracked",
  };
}

// What a period's totals show, with the Dashboard's wording. An empty period shows one line instead of figures. A
// non-empty period shows its coverage and missing-rate markers; an unknown figure is "—", never zero.
export type PeriodTotalsDisplay =
  | { kind: "empty"; message: string }
  | { kind: "figures"; income: string; expense: string; net: string; markers: string[] };

function figure(amount: string | null): string {
  return amount === null ? "—" : formatMoney(amount, "JPY");
}

export function periodTotalsDisplay(summary: MonthlyCashFlowSummary, coverageStatus: CoverageStatus): PeriodTotalsDisplay {
  if (summary.isEmpty) {
    return {
      kind: "empty",
      message: coverageStatus === "insufficient_history" ? "Insufficient tracking history." : "No posted income or spending this period.",
    };
  }
  const markers: string[] = [];
  if (coverageStatus === "partial_account_coverage") markers.push("Partial account coverage.");
  if (coverageStatus === "insufficient_history") markers.push("Insufficient tracking history.");
  const missing = summary.missingRateCount;
  if (missing > 0) markers.push(`${missing} ${missing === 1 ? "rate" : "rates"} missing`);
  return {
    kind: "figures",
    income: figure(summary.income.amount),
    expense: figure(summary.expense.amount),
    net: summary.net.amount === null ? "—" : formatSignedAmount(summary.net.amount, "JPY"),
    markers,
  };
}

// The period totals are period-wide. When the list also filters by search, kind, status or missing rates, the note says
// the totals ignore those filters; it is shown only then.
export const PERIOD_TOTALS_FILTER_NOTE = "Period totals · all posted income and expenses, filters not applied";

export function periodTotalsFilterNote(filters: {
  search: string;
  kind: string;
  status: string;
  missingJpyConversion: boolean;
}): string | null {
  const filtered = filters.search !== "" || filters.kind !== "all" || filters.status !== "all" || filters.missingJpyConversion;
  return filtered ? PERIOD_TOTALS_FILTER_NOTE : null;
}

// The empty option of the Transactions period picker. With no period selected and a From/To range set, the range is a
// custom one. Choosing the empty option clears the range, so with a period selected it reads "All dates".
export function transactionPeriodEmptyLabel(hasPeriod: boolean, hasRange: boolean): string {
  return !hasPeriod && hasRange ? "Custom dates" : "All dates";
}
