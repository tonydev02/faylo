// Shared input shape checks for ISO currency codes and owner-local dates. Pure: no I/O and no imports.
// A calendar date is checked by shape only; callers that need an existing day also parse it.

export const CURRENCY_CODE_PATTERN = /^[A-Z]{3}$/;
export const CALENDAR_DATE_PATTERN = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
export const MONTH_START_PATTERN = /^\d{4}-(0[1-9]|1[0-2])-01$/;
