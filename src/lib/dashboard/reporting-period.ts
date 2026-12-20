// Reporting period types and the start day setting (#101). Pure: no I/O. Period bounds always come from the database
// (public.reporting_period / reporting_periods); the app never derives them.

export const PERIOD_START_DAY_MIN = 1;
export const PERIOD_START_DAY_MAX = 28;
export const DEFAULT_PERIOD_START_DAY = 1;

// A reporting period as the database resolves it: its key (the first day of the month it is named after) and its
// inclusive owner-local bounds.
export type ReportingPeriod = {
  periodKey: string;
  startOn: string;
  endOn: string;
};

export type PeriodStartDayResult = { ok: true; value: number } | { ok: false };

const WHOLE_DAY_TEXT = /^[1-9][0-9]?$/;

// Accepts a whole day from 1 to 28 as a number or as form text. Anything else (0, 29, fractions, exponent or padded
// text, non-numbers) is refused.
export function parsePeriodStartDay(input: unknown): PeriodStartDayResult {
  let value: number;
  if (typeof input === "number") {
    value = input;
  } else if (typeof input === "string" && WHOLE_DAY_TEXT.test(input)) {
    value = Number(input);
  } else {
    return { ok: false };
  }
  if (!Number.isSafeInteger(value) || value < PERIOD_START_DAY_MIN || value > PERIOD_START_DAY_MAX) return { ok: false };
  return { ok: true, value };
}

const DATE_TEXT = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 86_400_000;

function utcMs(date: string): number {
  const [year, month, day] = date.split("-").map(Number);
  return Date.UTC(year, month - 1, day);
}

function isoDate(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function addDays(date: string, days: number): string {
  return isoDate(utcMs(date) + days * DAY_MS);
}

function addMonths(monthStartDate: string, months: number): string {
  const [year, month] = monthStartDate.split("-").map(Number);
  return isoDate(Date.UTC(year, month - 1 + months, 1));
}

// Day D of the named month when D <= 15, otherwise day D of the month before; D <= 28 always exists.
function nominalStart(periodKey: string, startDay: number): string {
  return startDay <= 15 ? addDays(periodKey, startDay - 1) : addDays(addMonths(periodKey, -1), startDay - 1);
}

// The reporting period that contains a local date for a start day. This mirrors the database rule so the Settings
// preview can show the period under a day that is not saved yet; the database remains the source of bounds.
export function periodForLocalDate(localDate: string, startDay: number): ReportingPeriod {
  if (!DATE_TEXT.test(localDate) || isoDate(utcMs(localDate)) !== localDate) throw new Error("Date must be a calendar date.");
  if (!Number.isSafeInteger(startDay) || startDay < PERIOD_START_DAY_MIN || startDay > PERIOD_START_DAY_MAX) {
    throw new Error("Period start day must be a whole day from 1 to 28.");
  }
  let periodKey = `${localDate.slice(0, 8)}01`;
  if (nominalStart(periodKey, startDay) > localDate) {
    periodKey = addMonths(periodKey, -1);
  } else if (nominalStart(addMonths(periodKey, 1), startDay) <= localDate) {
    periodKey = addMonths(periodKey, 1);
  }
  return {
    periodKey,
    startOn: nominalStart(periodKey, startDay),
    endOn: addDays(nominalStart(addMonths(periodKey, 1), startDay), -1),
  };
}

// The listed period whose bounds are exactly the given range, or null. Used by the Transactions period picker to show
// which period its From/To filter currently is.
export function matchPeriodToRange(periods: readonly ReportingPeriod[], startOn: string, endOn: string): ReportingPeriod | null {
  if (!startOn || !endOn) return null;
  return periods.find((period) => period.startOn === startOn && period.endOn === endOn) ?? null;
}
