import { monthEndDate } from "./monthly-summary.ts";

// Daily running income and expenses for the Dashboard Cash flow card (R1.2, #66).
// Rows come from monthly_daily_cash_flow: posted income/expense per owner-local day, JPY from the stored
// per-transaction snapshots. A running total only adds resolved amounts; a day with an unresolved conversion is
// flagged so the chart can mark it instead of drawing a zero.

export type CashFlowKind = "income" | "expense";

export type DailyCashFlowRow = {
  date: string;
  kind: CashFlowKind;
  transactionCount: number;
  // Whole-yen sum of the resolved transactions on this day; null when none of them resolved.
  resolvedJpyTotal: string | null;
  resolvedTransactionCount: number;
  unresolvedTransactionCount: number;
};

export type CashFlowSeriesValue = {
  // Resolved running total through this day, inclusive. It leaves out unresolved conversions.
  runningJpy: string;
  // Unresolved conversions posted on this day alone.
  dayUnresolvedCount: number;
  // Unresolved conversions posted up to and including this day. Non-zero means runningJpy is incomplete.
  runningUnresolvedCount: number;
};

export type CashFlowDay = {
  day: number;
  date: string;
  isToday: boolean;
  income: CashFlowSeriesValue;
  expense: CashFlowSeriesValue;
};

export type CashFlowTotal = {
  // Whole-yen sum of the resolved transactions. Null when some conversions are missing and none resolved: an
  // unconverted amount is never presented as a zero total.
  resolvedJpy: string | null;
  unresolvedCount: number;
  transactionCount: number;
};

export type CashFlowSeries = {
  // Day 1 through the last reported day: today for the current month, the month end for completed months.
  days: CashFlowDay[];
  income: CashFlowTotal;
  expense: CashFlowTotal;
  isEmpty: boolean;
};

const MONTH_START = /^\d{4}-(0[1-9]|1[0-2])-01$/;
const CALENDAR_DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

function assertMonthStart(monthStart: string): void {
  if (!MONTH_START.test(monthStart)) throw new Error("Month start must be the first day of a calendar month.");
}

function assertCalendarDate(value: string): void {
  if (!CALENDAR_DATE.test(value)) throw new Error("Date must be a calendar date.");
}

// Number of days the series runs through. A future month has no days; the current month stops at today.
export function cashFlowLastDay(monthStart: string, today: string): number {
  assertMonthStart(monthStart);
  assertCalendarDate(today);
  const monthKey = monthStart.slice(0, 7);
  const todayKey = today.slice(0, 7);
  if (todayKey === monthKey) return Number(today.slice(8, 10));
  if (todayKey < monthKey) return 0;
  return Number(monthEndDate(monthStart).slice(8, 10));
}

export function buildDailyCashFlow(input: {
  monthStart: string;
  today: string;
  rows: readonly DailyCashFlowRow[];
}): CashFlowSeries {
  const { monthStart, today, rows } = input;
  const lastDay = cashFlowLastDay(monthStart, today);
  const monthKey = monthStart.slice(0, 7);

  type DayAccumulator = { resolved: bigint; unresolved: number };
  const perDay = new Map<string, Record<CashFlowKind, DayAccumulator>>();
  const totals: Record<CashFlowKind, { resolved: bigint; resolvedTransactions: number; unresolved: number; transactions: number }> = {
    income: { resolved: BigInt(0), resolvedTransactions: 0, unresolved: 0, transactions: 0 },
    expense: { resolved: BigInt(0), resolvedTransactions: 0, unresolved: 0, transactions: 0 },
  };

  for (const row of rows) {
    assertCalendarDate(row.date);
    // The server already limits rows to the month and the economic cutoff; rows outside the series are ignored.
    if (!row.date.startsWith(`${monthKey}-`) || Number(row.date.slice(8, 10)) > lastDay) continue;
    let day = perDay.get(row.date);
    if (!day) {
      day = {
        income: { resolved: BigInt(0), unresolved: 0 },
        expense: { resolved: BigInt(0), unresolved: 0 },
      };
      perDay.set(row.date, day);
    }
    const accumulator = day[row.kind];
    const resolved = row.resolvedJpyTotal === null ? BigInt(0) : BigInt(row.resolvedJpyTotal);
    accumulator.resolved += resolved;
    accumulator.unresolved += row.unresolvedTransactionCount;
    totals[row.kind].resolved += resolved;
    totals[row.kind].resolvedTransactions += row.resolvedTransactionCount;
    totals[row.kind].unresolved += row.unresolvedTransactionCount;
    totals[row.kind].transactions += row.transactionCount;
  }

  const days: CashFlowDay[] = [];
  let runningIncome = BigInt(0);
  let runningExpense = BigInt(0);
  let runningIncomeUnresolved = 0;
  let runningExpenseUnresolved = 0;
  for (let day = 1; day <= lastDay; day += 1) {
    const date = `${monthKey}-${String(day).padStart(2, "0")}`;
    const dayTotals = perDay.get(date);
    runningIncome += dayTotals?.income.resolved ?? BigInt(0);
    runningExpense += dayTotals?.expense.resolved ?? BigInt(0);
    runningIncomeUnresolved += dayTotals?.income.unresolved ?? 0;
    runningExpenseUnresolved += dayTotals?.expense.unresolved ?? 0;
    days.push({
      day,
      date,
      isToday: date === today,
      income: {
        runningJpy: runningIncome.toString(),
        dayUnresolvedCount: dayTotals?.income.unresolved ?? 0,
        runningUnresolvedCount: runningIncomeUnresolved,
      },
      expense: {
        runningJpy: runningExpense.toString(),
        dayUnresolvedCount: dayTotals?.expense.unresolved ?? 0,
        runningUnresolvedCount: runningExpenseUnresolved,
      },
    });
  }

  return {
    days,
    income: totalFor(totals.income),
    expense: totalFor(totals.expense),
    isEmpty: totals.income.transactions === 0 && totals.expense.transactions === 0,
  };
}

function totalFor(total: { resolved: bigint; resolvedTransactions: number; unresolved: number; transactions: number }): CashFlowTotal {
  const noneResolved = total.unresolved > 0 && total.resolvedTransactions === 0;
  return {
    resolvedJpy: noneResolved ? null : total.resolved.toString(),
    unresolvedCount: total.unresolved,
    transactionCount: total.transactions,
  };
}

export function rateMissingLabel(count: number): string {
  return count === 1 ? "1 rate missing" : `${count} rates missing`;
}

// Shown next to a running total that leaves out unresolved conversions. Null when the total is complete so far.
export function runningIncompleteNote(value: CashFlowSeriesValue): string | null {
  if (value.runningUnresolvedCount === 0) return null;
  return `incomplete · ${rateMissingLabel(value.runningUnresolvedCount)} so far`;
}

// Shown on a day that itself has an unresolved conversion. Null when every conversion that day resolved.
export function dayUnresolvedNote(value: CashFlowSeriesValue): string | null {
  if (value.dayUnresolvedCount === 0) return null;
  return `${rateMissingLabel(value.dayUnresolvedCount)} on this day`;
}
