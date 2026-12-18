import { percentOf } from "../percent.ts";
import { subtractMoney } from "./presentation.ts";
import { CALENDAR_DATE_PATTERN, MONTH_START_PATTERN } from "../validation-patterns.ts";

// Pure Monthly summary calculation over the JPY totals of posted income and expense transactions for one month.
// The totals come from monthly_dashboard_totals (stored per-transaction JPY snapshots). Like Tracked assets, a
// missing rate is excluded and stated, never shown as zero: every derived figure is computed from the resolved
// subtotals and flagged incomplete when any conversion of the month is unresolved.

export type MonthlyKindJpyTotals = {
  resolvedJpyTotal: string | null;
  includedCount: number;
  unresolvedCount: number;
};

export type MonthlyFigure = {
  // Complete total, or the resolved subtotal when incomplete. Null when incomplete with nothing resolved.
  amount: string | null;
  complete: boolean;
};

export type IncomeSpent =
  | { kind: "percent"; label: string; complete: boolean }
  | { kind: "hidden" }
  | { kind: "unavailable" };

export type MonthlyCashFlowSummary = {
  isEmpty: boolean;
  income: MonthlyFigure;
  expense: MonthlyFigure;
  net: MonthlyFigure;
  incomeSpent: IncomeSpent;
  missingRateCount: number;
};

export type UnresolvedRow = { kind: string; currencyCode: string | null; resolved: boolean; occurredAt: string };

const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

function figureFor(totals: MonthlyKindJpyTotals): MonthlyFigure {
  if (totals.unresolvedCount > 0) return { amount: totals.resolvedJpyTotal, complete: false };
  return { amount: totals.resolvedJpyTotal ?? "0", complete: true };
}

// Income spent = expenses / income, two decimals truncated (see percentOf).
function incomeSpentLabel(expense: string, income: string): string {
  return `${percentOf(BigInt(expense), BigInt(income)) ?? "0.00"}%`;
}

export function summarizeMonthlyCashFlow(
  incomeTotals: MonthlyKindJpyTotals,
  expenseTotals: MonthlyKindJpyTotals,
): MonthlyCashFlowSummary {
  const income = figureFor(incomeTotals);
  const expense = figureFor(expenseTotals);
  const missingRateCount = incomeTotals.unresolvedCount + expenseTotals.unresolvedCount;
  const bothComplete = income.complete && expense.complete;
  // Net needs both sides. A side with no resolved conversion is unknown, so net is unknown too, never the other side alone.
  const sideUnknown = income.amount === null || expense.amount === null;

  const net: MonthlyFigure = {
    amount: sideUnknown
      ? null
      : subtractMoney(incomeTotals.resolvedJpyTotal ?? "0", expenseTotals.resolvedJpyTotal ?? "0", "JPY"),
    complete: bothComplete,
  };

  let incomeSpent: IncomeSpent;
  if (income.complete && income.amount === "0") {
    incomeSpent = { kind: "hidden" };
  } else if (incomeTotals.resolvedJpyTotal === null || incomeTotals.resolvedJpyTotal === "0" || expense.amount === null) {
    // Unknown share: no usable income to divide by (income unresolved, or only zero-value conversions resolved while
    // some are missing), or no expense has converted, so the expense side is unknown and never a 0.00% share.
    incomeSpent = { kind: "unavailable" };
  } else {
    incomeSpent = {
      kind: "percent",
      label: incomeSpentLabel(expenseTotals.resolvedJpyTotal ?? "0", incomeTotals.resolvedJpyTotal),
      complete: bothComplete,
    };
  }

  return {
    isEmpty: incomeTotals.includedCount === 0 && expenseTotals.includedCount === 0,
    income,
    expense,
    net,
    incomeSpent,
    missingRateCount,
  };
}

// Native currencies of income and expense transactions whose JPY conversion is unresolved, for the Details note.
// Rows after asOf are pending future-dated transactions; the monthly totals exclude them, so they are not named either.
export function unresolvedCurrencyCodes(rows: readonly UnresolvedRow[], asOf: string): string[] {
  const cutoff = Date.parse(asOf);
  if (Number.isNaN(cutoff)) throw new Error("asOf must be a timestamp.");
  const codes = new Set<string>();
  for (const row of rows) {
    if (Date.parse(row.occurredAt) > cutoff) continue;
    if ((row.kind === "income" || row.kind === "expense") && !row.resolved && row.currencyCode !== null) codes.add(row.currencyCode);
  }
  return [...codes].sort();
}

function parseMonthStart(monthStart: string): { year: number; monthIndex: number } {
  if (!MONTH_START_PATTERN.test(monthStart)) throw new Error("Month start must be the first day of a calendar month.");
  return { year: Number(monthStart.slice(0, 4)), monthIndex: Number(monthStart.slice(5, 7)) - 1 };
}

function lastDayOfMonth(year: number, monthIndex: number): number {
  return new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();
}

export function monthEndDate(monthStart: string): string {
  const { year, monthIndex } = parseMonthStart(monthStart);
  const day = String(lastDayOfMonth(year, monthIndex)).padStart(2, "0");
  return `${monthStart.slice(0, 7)}-${day}`;
}

export function monthDateRange(monthStart: string, today: string): string {
  const { monthIndex, year } = parseMonthStart(monthStart);
  if (!CALENDAR_DATE_PATTERN.test(today)) throw new Error("Today must be a calendar date.");
  const isCurrentMonth = today.slice(0, 7) === monthStart.slice(0, 7);
  const endDay = isCurrentMonth ? Number(today.slice(8, 10)) : lastDayOfMonth(year, monthIndex);
  return `${SHORT_MONTHS[monthIndex]} 1–${endDay}`;
}

// Month starts for the month picker: the twelve months up to the current month, plus the selected month when older.
export function monthOptions(currentMonthStart: string, selectedMonthStart: string, count = 12): string[] {
  const { year, monthIndex } = parseMonthStart(currentMonthStart);
  parseMonthStart(selectedMonthStart);
  const options: string[] = [];
  for (let offset = 0; offset < count; offset += 1) {
    const date = new Date(Date.UTC(year, monthIndex - offset, 1));
    options.push(`${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-01`);
  }
  if (!options.includes(selectedMonthStart)) options.push(selectedMonthStart);
  return options.sort().reverse();
}
