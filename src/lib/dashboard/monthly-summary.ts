import { subtractMoney } from "./presentation.ts";

// Pure Monthly summary calculation over the JPY totals of posted income and expense transactions for one month.
// The totals come from monthly_dashboard_totals (stored per-transaction JPY snapshots). Unresolved conversions are
// never counted as zero: a kind with any unresolved conversion is incomplete, and so is any figure derived from it.

export type MonthlyKindJpyTotals = {
  resolvedJpyTotal: string | null;
  includedCount: number;
  unresolvedCount: number;
};

export type MonthlyFigure = {
  // Complete total, or the resolved subtotal when incomplete (null when nothing resolved).
  amount: string | null;
  complete: boolean;
};

export type IncomeSpent =
  | { kind: "percent"; label: string }
  | { kind: "hidden" }
  | { kind: "unavailable" };

export type MonthlyCashFlowSummary = {
  isEmpty: boolean;
  income: MonthlyFigure;
  expense: MonthlyFigure;
  net: string | null;
  incomeSpent: IncomeSpent;
  missingRateCount: number;
};

const MONTH_START = /^\d{4}-(0[1-9]|1[0-2])-01$/;
const CALENDAR_DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

function figureFor(totals: MonthlyKindJpyTotals): MonthlyFigure {
  if (totals.unresolvedCount > 0) return { amount: totals.resolvedJpyTotal, complete: false };
  return { amount: totals.resolvedJpyTotal ?? "0", complete: true };
}

// Income spent = expenses / income, rounded half up to one decimal place.
function incomeSpentLabel(expense: string, income: string): string {
  const expenseMinor = BigInt(expense);
  const incomeMinor = BigInt(income);
  const tenths = (expenseMinor * BigInt(1000) + incomeMinor / BigInt(2)) / incomeMinor;
  return `${tenths / BigInt(10)}.${tenths % BigInt(10)}%`;
}

export function summarizeMonthlyCashFlow(
  incomeTotals: MonthlyKindJpyTotals,
  expenseTotals: MonthlyKindJpyTotals,
): MonthlyCashFlowSummary {
  const income = figureFor(incomeTotals);
  const expense = figureFor(expenseTotals);
  const bothComplete = income.complete && expense.complete;

  let incomeSpent: IncomeSpent;
  if (!bothComplete) {
    incomeSpent = { kind: "unavailable" };
  } else if (income.amount === "0") {
    incomeSpent = { kind: "hidden" };
  } else {
    incomeSpent = { kind: "percent", label: incomeSpentLabel(expense.amount ?? "0", income.amount ?? "0") };
  }

  return {
    isEmpty: incomeTotals.includedCount === 0 && expenseTotals.includedCount === 0,
    income,
    expense,
    net: bothComplete ? subtractMoney(income.amount ?? "0", expense.amount ?? "0", "JPY") : null,
    incomeSpent,
    missingRateCount: incomeTotals.unresolvedCount + expenseTotals.unresolvedCount,
  };
}

export function monthDateRange(monthStart: string, today: string): string {
  if (!MONTH_START.test(monthStart)) throw new Error("Month start must be the first day of a calendar month.");
  if (!CALENDAR_DATE.test(today)) throw new Error("Today must be a calendar date.");
  const year = Number(monthStart.slice(0, 4));
  const monthIndex = Number(monthStart.slice(5, 7)) - 1;
  const lastDay = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
  const isCurrentMonth = today.slice(0, 7) === monthStart.slice(0, 7);
  const endDay = isCurrentMonth ? Number(today.slice(8, 10)) : lastDay;
  return `${SHORT_MONTHS[monthIndex]} 1–${endDay}`;
}
