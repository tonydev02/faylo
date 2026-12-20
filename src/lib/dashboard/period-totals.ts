// Period totals shared by the Dashboard Monthly summary and the Transactions period totals (#103), so both read the
// same figures for one period. Pure: the rows come from monthly_dashboard_totals.
import { summarizeMonthlyCashFlow, type MonthlyCashFlowSummary, type MonthlyKindJpyTotals } from "./monthly-summary.ts";
import type { MonthlyDashboardTotal } from "./repository.ts";

export type MonthSummary = {
  coverageStatus: MonthlyDashboardTotal["coverageStatus"];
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

// The Monthly summary figures for one period: income, expenses, net and income spent, from the same rows the
// Dashboard card reads.
export function periodCashFlow(totals: MonthlyDashboardTotal[], periodKey: string): {
  income: MonthSummary | null;
  expense: MonthSummary | null;
  summary: MonthlyCashFlowSummary;
} {
  const income = summarizeMonth(rowsForMonth(totals, periodKey, "income"));
  const expense = summarizeMonth(rowsForMonth(totals, periodKey, "expense"));
  return { income, expense, summary: summarizeMonthlyCashFlow(kindJpyTotals(income), kindJpyTotals(expense)) };
}
