// Pure rules of the period control (#196): which periods the arrows and the month grid can reach, how each month tile
// looks, and the short names the control and the comparison labels use. Period keys are the first day of the named
// month ("2027-01-01" for January 2027). Bounds come from the database (earliest transaction period, current period);
// nothing here derives a period's dates.
import { MONTH_START_PATTERN } from "../validation-patterns.ts";

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"] as const;
const SHORT_MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

function assertPeriodKey(key: string): void {
  if (!MONTH_START_PATTERN.test(key)) throw new Error("Period key must be the first day of a calendar month.");
}

function yearOf(key: string): number {
  return Number(key.slice(0, 4));
}

function monthIndexOf(key: string): number {
  return Number(key.slice(5, 7)) - 1;
}

function keyFor(year: number, monthIndex: number): string {
  const normalizedYear = year + Math.floor(monthIndex / 12);
  const normalizedMonth = ((monthIndex % 12) + 12) % 12;
  return `${String(normalizedYear).padStart(4, "0")}-${String(normalizedMonth + 1).padStart(2, "0")}-01`;
}

export function previousPeriodKey(key: string): string {
  assertPeriodKey(key);
  return keyFor(yearOf(key), monthIndexOf(key) - 1);
}

export function nextPeriodKey(key: string): string {
  assertPeriodKey(key);
  return keyFor(yearOf(key), monthIndexOf(key) + 1);
}

// The next 12 periods after the current one can be opened (#231). The database has the same limit (private.future_reporting_from).
export const FUTURE_PERIOD_LIMIT = 12;

export function latestPeriodKey(currentKey: string): string {
  assertPeriodKey(currentKey);
  return keyFor(yearOf(currentKey), monthIndexOf(currentKey) + FUTURE_PERIOD_LIMIT);
}

// " · so far" for the current period, " · upcoming" for a later one, nothing for a past one.
function periodStatus(key: string, currentKey: string): string {
  if (key === currentKey) return " · so far";
  return key > currentKey ? " · upcoming" : "";
}

// The twelve month keys of a year, January first.
export function monthsOfYear(year: number): string[] {
  return Array.from({ length: 12 }, (_, index) => keyFor(year, index));
}

// The previous arrow is disabled on the earliest period, and the next arrow on the last one the page opens (#231).
export function canGoPrevious(key: string, earliestKey: string): boolean {
  assertPeriodKey(key);
  assertPeriodKey(earliestKey);
  return key > earliestKey;
}

export function canGoNext(key: string, lastKey: string): boolean {
  assertPeriodKey(key);
  assertPeriodKey(lastKey);
  return key < lastKey;
}

export function canGoPreviousYear(year: number, earliestYear: number): boolean {
  return year > earliestYear;
}

export function canGoNextYear(year: number, lastYear: number): boolean {
  return year < lastYear;
}

// "January 2027": the month and year a period is named after (#97).
export function monthYearName(key: string): string {
  assertPeriodKey(key);
  return `${MONTH_NAMES[monthIndexOf(key)]} ${yearOf(key)}`;
}

// "Jan": the grid's short month name.
export function shortMonthName(key: string): string {
  assertPeriodKey(key);
  return SHORT_MONTH_NAMES[monthIndexOf(key)];
}

// The control's name: "January 2027 · so far" for the current period, "October 2023" for any other, and a later period reads
// "February 2027 · upcoming".
export function controlName(key: string, currentKey: string): string {
  assertPeriodKey(currentKey);
  return `${monthYearName(key)}${periodStatus(key, currentKey)}`;
}

// The name the control shows: a period's name when one is selected, else Custom dates for a From/To range, else All dates.
export function periodNameFor(input: { selectedKey: string | null; currentKey: string; customRange: boolean }): string {
  if (input.selectedKey !== null) return controlName(input.selectedKey, input.currentKey);
  return input.customRange ? "Custom dates" : "All dates";
}

// The short form the control shows where the full name does not fit beside the Monthly summary title (#196): "Sep 2027 · so far",
// and a later period reads "Feb 2027 · upcoming".
export function shortControlName(key: string, currentKey: string): string {
  assertPeriodKey(currentKey);
  return `${shortMonthName(key)} ${yearOf(key)}${periodStatus(key, currentKey)}`;
}

// The short form of periodNameFor. All dates and Custom dates are already short.
export function shortPeriodNameFor(input: { selectedKey: string | null; currentKey: string; customRange: boolean }): string {
  if (input.selectedKey !== null) return shortControlName(input.selectedKey, input.currentKey);
  return input.customRange ? "Custom dates" : "All dates";
}

// The short month name used in comparison labels ("Income vs December").
export function comparisonMonthName(key: string): string {
  assertPeriodKey(key);
  return MONTH_NAMES[monthIndexOf(key)];
}

export type MonthTile = {
  key: string;
  // Before the earliest transaction period, or after the last period the page opens. Cannot be chosen.
  disabled: boolean;
  // Inside the bounds with no transactions: shown dimmed, still selectable.
  dimmed: boolean;
  current: boolean;
  // One of the 12 periods after the current one (#231), also where the page does not open it.
  upcoming: boolean;
  selected: boolean;
};

export function monthTile(input: {
  key: string;
  earliestKey: string;
  currentKey: string;
  withTransactions: ReadonlySet<string>;
  selectedKey: string | null;
  // The last period the page opens. Without it the current period is the last (the Dashboard).
  lastKey?: string;
}): MonthTile {
  const { key, earliestKey, currentKey, withTransactions, selectedKey, lastKey = currentKey } = input;
  assertPeriodKey(key);
  const disabled = key < earliestKey || key > lastKey;
  return {
    key,
    disabled,
    dimmed: !disabled && !withTransactions.has(key),
    current: key === currentKey,
    upcoming: key > currentKey && key <= latestPeriodKey(currentKey),
    selected: key === selectedKey,
  };
}

export type PeriodYearInput = { year: number; earliestKey: string; currentKey: string };

// The year request the control sends to the server: a whole year and two ordered period keys. Anything else is refused.
export function parsePeriodYearInput(input: unknown): { ok: true; value: PeriodYearInput } | { ok: false } {
  if (typeof input !== "object" || input === null) return { ok: false };
  const { year, earliestKey, currentKey } = input as Record<string, unknown>;
  if (typeof year !== "number" || !Number.isSafeInteger(year) || year < 1900 || year > 2999) return { ok: false };
  if (typeof earliestKey !== "string" || typeof currentKey !== "string") return { ok: false };
  if (!MONTH_START_PATTERN.test(earliestKey) || !MONTH_START_PATTERN.test(currentKey) || earliestKey > currentKey) return { ok: false };
  return { ok: true, value: { year, earliestKey, currentKey } };
}

// "1st", "2nd", "3rd", "25th": the ordinal of a day of the month (#196 panel note).
export function ordinalDay(day: number): string {
  if (!Number.isSafeInteger(day) || day < 1 || day > 31) throw new RangeError(`not a day of the month: ${day}`);
  const tens = day % 100;
  if (tens >= 11 && tens <= 13) return `${day}th`;
  const last = day % 10;
  if (last === 1) return `${day}st`;
  if (last === 2) return `${day}nd`;
  if (last === 3) return `${day}rd`;
  return `${day}th`;
}
