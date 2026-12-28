import { MONTH_START_PATTERN } from "../validation-patterns.ts";
import { latestPeriodKey } from "./period-navigation.ts";
import { amountTooLarge } from "../validation-limits.ts";
// A refusal can carry one follow-up link, for example to the monthly budget that must be raised first (#145).
// field: a refusal of the amount names the limit field, which the form focuses (#200).
export type BudgetActionState = { kind?: "success" | "error"; message?: string; action?: { href: string; label: string }; field?: "limitJpy" };

const WHOLE_YEN_PATTERN = /^(0|[1-9][0-9]*)$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseBudgetFormInput(input: {
  categoryId: unknown;
  monthStart: unknown;
  limitJpy: unknown;
}): { ok: true; categoryId: string; monthStart: string; limitJpy: string }
  | { ok: false; field: "categoryId" | "monthStart" | "limitJpy" } {
  if (typeof input.categoryId !== "string" || !UUID_PATTERN.test(input.categoryId)) return { ok: false, field: "categoryId" };
  if (typeof input.monthStart !== "string" || !MONTH_START_PATTERN.test(input.monthStart)
    || Number.isNaN(Date.parse(`${input.monthStart}T00:00:00.000Z`))) return { ok: false, field: "monthStart" };
  if (typeof input.limitJpy !== "string" || !WHOLE_YEN_PATTERN.test(input.limitJpy)) return { ok: false, field: "limitJpy" };
  return { ok: true, categoryId: input.categoryId, monthStart: input.monthStart, limitJpy: input.limitJpy };
}

export function parseBudgetRemovalInput(input: {
  categoryId: unknown;
  monthStart: unknown;
}): { ok: true; categoryId: string; monthStart: string }
  | { ok: false; field: "categoryId" | "monthStart" } {
  if (typeof input.categoryId !== "string" || !UUID_PATTERN.test(input.categoryId)) return { ok: false, field: "categoryId" };
  if (typeof input.monthStart !== "string" || !MONTH_START_PATTERN.test(input.monthStart)
    || Number.isNaN(Date.parse(`${input.monthStart}T00:00:00.000Z`))) return { ok: false, field: "monthStart" };
  return { ok: true, categoryId: input.categoryId, monthStart: input.monthStart };
}

// A budget can be set for a past period, the current one or one of the next 12 (#231). The current key comes from the database
// (public.reporting_periods), so a start day other than 1 is honoured.
export function isBudgetablePeriodKey(monthStart: string, currentPeriodKey: string): boolean {
  return MONTH_START_PATTERN.test(monthStart) && MONTH_START_PATTERN.test(currentPeriodKey) && monthStart <= latestPeriodKey(currentPeriodKey);
}

// What a budget save applies to (#192). A form without the field saves this month.
export function parseApplyTo(value: unknown): "month" | "later" | null {
  if (value === null || value === undefined || value === "month") return "month";
  return value === "later" ? "later" : null;
}

// A whole-yen amount as the budget forms submit it (#193): digits only, no sign, comma, space, decimals or leading zero.
export function parseWholeYen(value: unknown): string | null {
  return typeof value === "string" && WHOLE_YEN_PATTERN.test(value) ? value : null;
}

// A whole-yen amount with more digits than the owner's limit (#246). Any other text is refused by the parsers above.
export function isWholeYenTooLarge(value: unknown): boolean {
  const yen = parseWholeYen(value);
  return yen !== null && amountTooLarge(yen);
}
