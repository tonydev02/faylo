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
