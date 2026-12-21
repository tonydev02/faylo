// Pure rules for investment valuations (#107). Dates are owner-local YYYY-MM-DD strings; no timestamps are compared.

export const STALE_AFTER_DAYS = 30;

const DAY_MS = 86_400_000;

export type InvestmentValueInput = {
  valuedOn: string | null;
  balance: string | null;
  transfersSince: string | null;
};

export type InvestmentValueState = {
  hasValue: boolean;
  valuedOn: string | null;
  balance: string | null;
  transfersSince: string | null;
  stale: boolean;
};

// The owner's local calendar date for an instant, read in the owner's timezone (for example Asia/Tokyo).
export function localDateIn(timeZone: string, instant: Date): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    day: "2-digit",
    month: "2-digit",
    timeZone,
    year: "numeric",
  }).formatToParts(instant);
  const part = (type: "year" | "month" | "day") => parts.find((candidate) => candidate.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

// Whole calendar days from one local date to another. Local dates have no time of day, so UTC arithmetic is exact.
export function daysBetweenLocalDates(fromDate: string, toDate: string): number {
  return Math.round((Date.parse(`${toDate}T00:00:00Z`) - Date.parse(`${fromDate}T00:00:00Z`)) / DAY_MS);
}

// Stale means more than 30 days since the latest value: exactly 30 days is still current.
export function isValuationStale(valuedOn: string | null, localToday: string): boolean {
  if (valuedOn === null) return false;
  return daysBetweenLocalDates(valuedOn, localToday) > STALE_AFTER_DAYS;
}

// Key for one row of the valuation history. Every save changes updated_at, even when no value changed, so a row remounts
// closed after any save, including one with no changes. Keying on the values alone left the edit form open in that case.
export function valuationRowKey(valuation: { id: string; updatedAt: string }): string {
  return `value:${valuation.id}:${valuation.updatedAt}`;
}

// An account with no valuation has no value. Contributions and the opening snapshot never provide one.
export function investmentValueState(input: InvestmentValueInput, localToday: string): InvestmentValueState {
  const hasValue = input.valuedOn !== null && input.balance !== null;
  return {
    hasValue,
    valuedOn: hasValue ? input.valuedOn : null,
    balance: hasValue ? input.balance : null,
    transfersSince: hasValue ? input.transfersSince : null,
    stale: hasValue && isValuationStale(input.valuedOn, localToday),
  };
}
