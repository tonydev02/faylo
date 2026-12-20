import { CALENDAR_DATE_PATTERN } from "../validation-patterns.ts";
import { formatShortDate } from "./period-label.ts";

// Daily running income and expenses for the Dashboard Cash flow card (R1.2, #66; period bounds #101).
// Rows come from monthly_daily_cash_flow: posted income/expense per owner-local day, JPY from the stored
// per-transaction snapshots. A running total only adds resolved amounts; a day with an unresolved conversion is
// flagged so the chart can mark it instead of drawing a zero.
// The period bounds come from public.reporting_period; the x-axis covers every day of the period, while the reported
// days (and so the running totals) stop at today for the current period.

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
  // Resolved running total through this day, inclusive. It leaves out unresolved conversions. Null when some
  // conversions are unresolved so far and none has resolved yet: the total is unknown, never a zero.
  runningJpy: string | null;
  // Resolved conversions posted up to and including this day.
  runningResolvedCount: number;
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

export type CashFlowAxisTick = {
  // Index into the period's days (0 is the period start, periodDays - 1 is its end).
  index: number;
  label: string;
};

export type CashFlowSeries = {
  // Reported days: the period start through today for the current period, through its end for completed periods.
  days: CashFlowDay[];
  // Every day of the period; the chart's x-axis runs over these.
  periodDays: number;
  startOn: string;
  endOn: string;
  income: CashFlowTotal;
  expense: CashFlowTotal;
  isEmpty: boolean;
};

// Day-of-month marks drawn between the period's two end labels.
const TICK_DAYS = [1, 5, 10, 15, 20, 25, 30];

function assertCalendarDate(value: string): void {
  if (!CALENDAR_DATE_PATTERN.test(value)) throw new Error("Date must be a calendar date.");
}

function dayOffset(fromOn: string, toOn: string): number {
  return Math.round((Date.parse(`${toOn}T00:00:00Z`) - Date.parse(`${fromOn}T00:00:00Z`)) / 86_400_000);
}

function dateAt(startOn: string, offset: number): string {
  return new Date(Date.parse(`${startOn}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10);
}

function assertPeriod(startOn: string, endOn: string, today: string): void {
  assertCalendarDate(startOn);
  assertCalendarDate(endOn);
  assertCalendarDate(today);
  if (endOn < startOn) throw new Error("Period end must not be before its start.");
}

// Number of days the series reports: the whole period when completed, the days up to today when current, none before it.
export function reportedDayCount(startOn: string, endOn: string, today: string): number {
  assertPeriod(startOn, endOn, today);
  if (today < startOn) return 0;
  const lastReported = today < endOn ? today : endOn;
  return dayOffset(startOn, lastReported) + 1;
}

// Axis labels: both ends carry the date, and day-of-month marks sit between them, clear of the ends.
// Day-of-month labels keep at least this many days from the previous label and from the end label, and their text
// must fit: about 7px a character at the 12px axis text, with 12px clear between neighbouring labels. The first label
// is anchored at the plot's left edge and the last at its right edge. The first and last labels are always shown.
const MIN_TICK_GAP_DAYS = 4;
const LABEL_CHAR_PX = 7;
const LABEL_CLEARANCE_PX = 12;

type LabelBox = { left: number; right: number };

function labelBox(label: string, anchor: "start" | "middle" | "end", x: number): LabelBox {
  const width = label.length * LABEL_CHAR_PX;
  if (anchor === "start") return { left: x, right: x + width };
  if (anchor === "end") return { left: x - width, right: x };
  return { left: x - width / 2, right: x + width / 2 };
}

// Axis labels for a period at the given plot width (in pixels). The chart calls this with the width it measured.
export function cashFlowAxisTicks(startOn: string, endOn: string, plotWidth: number): CashFlowAxisTick[] {
  assertPeriod(startOn, endOn, startOn);
  if (!Number.isFinite(plotWidth) || plotWidth <= 0) throw new Error("Plot width must be a positive number of pixels.");
  const lastIndex = dayOffset(startOn, endOn);
  const xOf = (index: number) => (lastIndex === 0 ? 0 : (plotWidth * index) / lastIndex);
  const first: CashFlowAxisTick = { index: 0, label: formatShortDate(startOn) };
  const last: CashFlowAxisTick = { index: lastIndex, label: formatShortDate(endOn) };
  const endBox = labelBox(last.label, "end", xOf(lastIndex));
  const ticks: CashFlowAxisTick[] = [first];
  let previousBox = labelBox(first.label, "start", xOf(0));
  for (let index = 1; index < lastIndex; index += 1) {
    const day = Number(dateAt(startOn, index).slice(8, 10));
    if (!TICK_DAYS.includes(day)) continue;
    const previous = ticks[ticks.length - 1];
    if (index - previous.index < MIN_TICK_GAP_DAYS || lastIndex - index < MIN_TICK_GAP_DAYS) continue;
    const label = String(day);
    const box = labelBox(label, "middle", xOf(index));
    if (box.left < previousBox.right + LABEL_CLEARANCE_PX || box.right + LABEL_CLEARANCE_PX > endBox.left) continue;
    ticks.push({ index, label });
    previousBox = box;
  }
  ticks.push(last);
  return ticks;
}

export function buildDailyCashFlow(input: {
  startOn: string;
  endOn: string;
  today: string;
  rows: readonly DailyCashFlowRow[];
}): CashFlowSeries {
  const { startOn, endOn, today, rows } = input;
  const reported = reportedDayCount(startOn, endOn, today);
  const lastReportedDate = dateAt(startOn, reported - 1);

  type DayAccumulator = { resolved: bigint; resolvedTransactions: number; unresolved: number };
  const perDay = new Map<string, Record<CashFlowKind, DayAccumulator>>();
  const totals: Record<CashFlowKind, { resolved: bigint; resolvedTransactions: number; unresolved: number; transactions: number }> = {
    income: { resolved: BigInt(0), resolvedTransactions: 0, unresolved: 0, transactions: 0 },
    expense: { resolved: BigInt(0), resolvedTransactions: 0, unresolved: 0, transactions: 0 },
  };

  for (const row of rows) {
    assertCalendarDate(row.date);
    // The server already limits rows to the period and the economic cutoff; rows outside the reported days are ignored.
    if (row.date < startOn || row.date > lastReportedDate) continue;
    let day = perDay.get(row.date);
    if (!day) {
      day = {
        income: { resolved: BigInt(0), resolvedTransactions: 0, unresolved: 0 },
        expense: { resolved: BigInt(0), resolvedTransactions: 0, unresolved: 0 },
      };
      perDay.set(row.date, day);
    }
    const accumulator = day[row.kind];
    const resolved = row.resolvedJpyTotal === null ? BigInt(0) : BigInt(row.resolvedJpyTotal);
    accumulator.resolved += resolved;
    accumulator.resolvedTransactions += row.resolvedTransactionCount;
    accumulator.unresolved += row.unresolvedTransactionCount;
    totals[row.kind].resolved += resolved;
    totals[row.kind].resolvedTransactions += row.resolvedTransactionCount;
    totals[row.kind].unresolved += row.unresolvedTransactionCount;
    totals[row.kind].transactions += row.transactionCount;
  }

  const days: CashFlowDay[] = [];
  const running: Record<CashFlowKind, { resolved: bigint; resolvedTransactions: number; unresolved: number }> = {
    income: { resolved: BigInt(0), resolvedTransactions: 0, unresolved: 0 },
    expense: { resolved: BigInt(0), resolvedTransactions: 0, unresolved: 0 },
  };
  for (let offset = 0; offset < reported; offset += 1) {
    const date = dateAt(startOn, offset);
    const dayTotals = perDay.get(date);
    for (const kind of ["income", "expense"] as const) {
      const dayTotal = dayTotals?.[kind];
      running[kind].resolved += dayTotal?.resolved ?? BigInt(0);
      running[kind].resolvedTransactions += dayTotal?.resolvedTransactions ?? 0;
      running[kind].unresolved += dayTotal?.unresolved ?? 0;
    }
    days.push({
      day: Number(date.slice(8, 10)),
      date,
      isToday: date === today,
      income: seriesValue(running.income, dayTotals?.income.unresolved ?? 0),
      expense: seriesValue(running.expense, dayTotals?.expense.unresolved ?? 0),
    });
  }

  return {
    days,
    periodDays: dayOffset(startOn, endOn) + 1,
    startOn,
    endOn,
    income: totalFor(totals.income),
    expense: totalFor(totals.expense),
    isEmpty: totals.income.transactions === 0 && totals.expense.transactions === 0,
  };
}

// A running total is unknown only while unresolved conversions exist and none has resolved yet in the month.
function seriesValue(
  running: { resolved: bigint; resolvedTransactions: number; unresolved: number },
  dayUnresolvedCount: number,
): CashFlowSeriesValue {
  const noneResolvedYet = running.unresolved > 0 && running.resolvedTransactions === 0;
  return {
    runningJpy: noneResolvedYet ? null : running.resolved.toString(),
    runningResolvedCount: running.resolvedTransactions,
    dayUnresolvedCount,
    runningUnresolvedCount: running.unresolved,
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
