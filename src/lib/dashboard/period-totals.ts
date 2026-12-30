// Period totals shared by the Dashboard Monthly summary and the Transactions period totals (#103), so both read the
// same figures and wording for one period. Pure: the rows come from monthly_dashboard_totals.
import { formatMoney } from "../accounts/money.ts";
import { RATE_MISSING, RATE_PENDING } from "../missing-rate-labels.ts";
import { isStatusFiltered } from "../transactions/status-filter.ts";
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

// What the Transactions period totals show (#131). An empty period shows one line instead of figures. A figure with
// rates still missing reads "At least" with its resolved part; with nothing resolved it reads "Rate missing". Net is a
// dash while any rate is missing. A figure is never shown as a zero it does not have. The Dashboard reads periodCashFlow
// directly and keeps its own wording.
export type TotalFigure = {
  // A signed amount, "Rate missing", or "¥0" for a complete zero.
  text: string;
  // True when rates are missing and the text is the resolved part only.
  atLeast: boolean;
  // Posted transactions of this kind in the period.
  posted: number;
  // Transactions of this kind whose JPY conversion is not resolved.
  missing: number;
};

export type PeriodTotalsDisplay =
  | { kind: "empty"; message: string }
  | {
    kind: "figures";
    income: TotalFigure;
    expense: TotalFigure;
    net: { text: string; missing: number };
    markers: string[];
  };

// Posted and unresolved counts of one side (income or expense) for the period, from the same monthly rows.
export type SideCounts = { posted: number; missing: number };
export type PeriodSides = { income: SideCounts; expense: SideCounts };

function signedFigure(amount: string, sign: "+" | "−"): string {
  if (/^0+$/.test(amount)) return formatMoney(amount, "JPY");
  return `${sign}${formatMoney(amount.replace(/^-/, ""), "JPY")}`;
}

// Net is a dash while any rate is missing, and signed otherwise (a negative net reads with a minus sign).
function netText(summary: MonthlyCashFlowSummary): string {
  if (summary.missingRateCount > 0 || summary.net.amount === null) return "—";
  const amount = summary.net.amount;
  if (/^0+$/.test(amount)) return formatMoney("0", "JPY");
  return amount.startsWith("-") ? `−${formatMoney(amount.slice(1), "JPY")}` : `+${formatMoney(amount, "JPY")}`;
}

// A side's figure. With nothing resolved (or a zero with rates missing) it reads Rate missing, never a zero.
// upcoming: a future period (#231). Its rates cannot be looked up before the date, so the words are Rate pending.
function totalFigure(amount: string | null, sign: "+" | "−", sides: SideCounts, upcoming: boolean): TotalFigure {
  const { posted, missing } = sides;
  if (amount === null || (missing > 0 && /^0+$/.test(amount))) return { text: upcoming ? RATE_PENDING : RATE_MISSING, atLeast: false, posted, missing };
  return { text: signedFigure(amount, sign), atLeast: missing > 0, posted, missing };
}

// upcoming: a future period (#231). Its rates cannot be looked up before the date, so the words are Rate pending.
export function periodTotalsDisplay(
  summary: MonthlyCashFlowSummary,
  coverageStatus: CoverageStatus,
  sides: PeriodSides = { income: { posted: 0, missing: 0 }, expense: { posted: 0, missing: 0 } },
  upcoming = false,
): PeriodTotalsDisplay {
  if (summary.isEmpty) {
    return {
      kind: "empty",
      message: coverageStatus === "insufficient_history" ? "Insufficient tracking history." : upcoming ? "No upcoming income or spending entered for this period." : "No posted income or spending this period.",
    };
  }
  const markers: string[] = [];
  if (coverageStatus === "partial_account_coverage") markers.push("Partial account coverage.");
  if (coverageStatus === "insufficient_history") markers.push("Insufficient tracking history.");
  return {
    kind: "figures",
    income: totalFigure(summary.income.amount, "+", sides.income, upcoming),
    expense: totalFigure(summary.expense.amount, "−", sides.expense, upcoming),
    net: { text: netText(summary), missing: summary.missingRateCount },
    markers,
  };
}

// The period totals are period-wide. When the list also filters by search, kind, status, category, account or missing rates, the note says
// the totals ignore those filters; it is shown only then.
export const PERIOD_TOTALS_FILTER_NOTE = "Period totals · all posted income and expenses, filters not applied";

export function periodTotalsFilterNote(filters: {
  search: string;
  kind: string;
  status: string;
  categoryId?: string;
  accountId?: string;
  missingJpyConversion: boolean;
}): string | null {
  const filtered = filters.search !== "" || filters.kind !== "all" || isStatusFiltered(filters.status)
    || Boolean(filters.categoryId) || Boolean(filters.accountId) || filters.missingJpyConversion;
  return filtered ? PERIOD_TOTALS_FILTER_NOTE : null;
}
