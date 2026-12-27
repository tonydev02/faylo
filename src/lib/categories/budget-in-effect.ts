import { isRecord } from "./structure.ts";

// Issue #191: the overall monthly budget in effect for one period, read from budgets_in_effect: the month's own (custom)
// value, else the default for the month. The categories' values come from monthly_category_rollup, which uses the same
// resolver. Money is whole-yen text, as the database returns it.

const WHOLE_YEN_PATTERN = /^(0|[1-9]\d*)$/;

export type MonthlyBudgetInEffect = {
  periodKey: string;
  // The amount the month shows.
  limitJpy: string;
  // True when the month has its own value; false when the amount is the default.
  isCustom: boolean;
  // The default for the month, also beside a custom value. Null when there is none.
  defaultJpy: string | null;
};

// undefined means the value is present but not whole yen.
function wholeYenOrNull(value: unknown): string | null | undefined {
  if (value === null) return null;
  return typeof value === "string" && WHOLE_YEN_PATTERN.test(value) ? value : undefined;
}

// The overall row is the one with no category. Null: the month has no overall budget. undefined: the answer is not readable,
// so the caller reports the budget as unavailable, never as "none".
export function parseMonthlyBudgetInEffect(rows: unknown, periodKey: string): MonthlyBudgetInEffect | null | undefined {
  if (!Array.isArray(rows)) return undefined;
  const overall = rows.filter((row) => isRecord(row) && row.category_id === null);
  if (overall.length !== 1) return undefined;
  const row: Record<string, unknown> = overall[0];
  const limitJpy = wholeYenOrNull(row.budget_in_effect_jpy);
  const defaultJpy = wholeYenOrNull(row.default_jpy);
  if (limitJpy === undefined || defaultJpy === undefined || typeof row.is_custom !== "boolean") return undefined;
  if (limitJpy === null) return null;
  return { periodKey, limitJpy, isCustom: row.is_custom, defaultJpy };
}
