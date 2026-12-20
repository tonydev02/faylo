// The one presentation of reporting periods (#101): every period name, range and "so far" label comes from here.
// Input is a period as the database resolved it; nothing here derives a boundary.
import { CALENDAR_DATE_PATTERN, MONTH_START_PATTERN } from "../validation-patterns.ts";
import { monthEndDate } from "./monthly-summary.ts";
import type { ReportingPeriod } from "./reporting-period.ts";

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"] as const;
const SHORT_MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

function assertPeriodKey(periodKey: string): void {
  if (!MONTH_START_PATTERN.test(periodKey)) throw new Error("Period key must be the first day of a calendar month.");
}

function assertCalendarDate(value: string): void {
  if (!CALENDAR_DATE_PATTERN.test(value)) throw new Error("Date must be a calendar date.");
}

// "Dec 25": short month and day, no year and no leading zero.
export function formatShortDate(date: string): string {
  assertCalendarDate(date);
  return `${SHORT_MONTH_NAMES[Number(date.slice(5, 7)) - 1]} ${Number(date.slice(8, 10))}`;
}

// "Dec 25 – Jan 24", with the same spaced en dash everywhere.
export function periodRangeText(startOn: string, endOn: string): string {
  return `${formatShortDate(startOn)} – ${formatShortDate(endOn)}`;
}

// A period is a calendar month when it runs from its first day to its last. Its range is then left out of labels.
export function isCalendarMonthPeriod(period: ReportingPeriod): boolean {
  assertPeriodKey(period.periodKey);
  return period.startOn === period.periodKey && period.endOn === monthEndDate(period.periodKey);
}

// Name and year of the month a period is named after: "January 2027" or, for the current period, "January".
function monthName(periodKey: string): string {
  return MONTH_NAMES[Number(periodKey.slice(5, 7)) - 1];
}

// Label for the month picker, the Monthly summary and the Cash flow card:
//   past period, pay-cycle:  "January 2027 · Dec 25 – Jan 24"
//   current, pay-cycle:      "January · so far (Dec 25 – today)"
//   past calendar month:     "November 2026"
//   current calendar month:  "December · so far"
export function periodLabel(period: ReportingPeriod, currentPeriodKey: string): string {
  assertPeriodKey(period.periodKey);
  assertPeriodKey(currentPeriodKey);
  const calendar = isCalendarMonthPeriod(period);
  const isCurrent = period.periodKey === currentPeriodKey;
  if (isCurrent) {
    const name = `${monthName(period.periodKey)} · so far`;
    return calendar ? name : `${name} (${formatShortDate(period.startOn)} – today)`;
  }
  const named = `${monthName(period.periodKey)} ${period.periodKey.slice(0, 4)}`;
  return calendar ? named : `${named} · ${periodRangeText(period.startOn, period.endOn)}`;
}

// Options for every period picker (Dashboard, Budgets, Transactions): newest first, value "YYYY-MM" for the period key.
// A selected period outside the recent list is still offered, so a picked older period never disappears.
export function periodOptions(
  periods: readonly ReportingPeriod[],
  selected: ReportingPeriod,
  currentPeriodKey: string,
): { value: string; label: string }[] {
  const listed = periods.some((period) => period.periodKey === selected.periodKey) ? [...periods] : [...periods, selected];
  return listed
    .sort((left, right) => right.periodKey.localeCompare(left.periodKey))
    .map((period) => ({ value: period.periodKey.slice(0, 7), label: periodLabel(period, currentPeriodKey) }));
}
