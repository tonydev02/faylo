import { isRecord, wholeCount } from "./structure.ts";

// Issue #198: one row of monthly_category_rollup. Top-level rows carry their subcategories' spend (each transaction once)
// and the budget in effect (a value of its own, else the sum of its subcategories' values, archived ones included as
// decision 29 of #194 says; budget_source tells which). A value of its own is the month's custom value, else the default
// for the month (#191): budgetIsCustom tells which, and defaultBudgetJpy is the default, also beside a custom value.
// Money is text, as the database returns it: whole yen for JPY fields, decimal text for native totals.

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const WHOLE_YEN_PATTERN = /^-?\d+$/;
const DECIMAL_PATTERN = /^-?\d+(\.\d+)?$/;

export type MonthlyCategoryRollupRow = {
  categoryId: string;
  parentCategoryId: string | null;
  categoryName: string;
  parentCategoryName: string | null;
  isArchived: boolean;
  nativeTotals: { currencyCode: string; nativeTotal: string; transactionCount: number }[];
  includedTransactionCount: number;
  resolvedTotalJpy: string | null;
  resolvedTransactionCount: number;
  unresolvedTransactionCount: number;
  ownBudgetJpy: string | null;
  budgetInEffectJpy: string | null;
  budgetSource: "own" | "subcategories" | null;
  budgetIsCustom: boolean;
  defaultBudgetJpy: string | null;
  asOf: string;
};

// undefined means the value is present but not a UUID; null means no parent.
function uuidOrNull(value: unknown): string | null | undefined {
  if (value === null) return null;
  return typeof value === "string" && UUID_PATTERN.test(value) ? value : undefined;
}

function textOrNull(value: unknown): string | null | undefined {
  if (value === null) return null;
  return typeof value === "string" ? value : undefined;
}

function wholeYenOrNull(value: unknown): string | null | undefined {
  if (value === null) return null;
  return typeof value === "string" && WHOLE_YEN_PATTERN.test(value) ? value : undefined;
}

function parseNativeTotals(value: unknown): MonthlyCategoryRollupRow["nativeTotals"] | null {
  if (!Array.isArray(value)) return null;
  const totals: MonthlyCategoryRollupRow["nativeTotals"] = [];
  for (const entry of value) {
    if (!isRecord(entry) || typeof entry.currency_code !== "string" || entry.currency_code.length === 0
      || typeof entry.native_total !== "string" || !DECIMAL_PATTERN.test(entry.native_total)) return null;
    const transactionCount = wholeCount(entry.transaction_count);
    if (transactionCount === null) return null;
    totals.push({ currencyCode: entry.currency_code, nativeTotal: entry.native_total, transactionCount });
  }
  return totals;
}

export function parseMonthlyCategoryRollupRow(value: unknown): MonthlyCategoryRollupRow | null {
  if (!isRecord(value)) return null;
  const categoryId = uuidOrNull(value.category_id);
  const parentCategoryId = uuidOrNull(value.parent_category_id);
  const categoryName = textOrNull(value.category_name);
  const parentCategoryName = textOrNull(value.parent_category_name);
  const resolvedTotalJpy = wholeYenOrNull(value.resolved_total_jpy);
  const ownBudgetJpy = wholeYenOrNull(value.own_budget_jpy);
  const budgetInEffectJpy = wholeYenOrNull(value.budget_in_effect_jpy);
  const defaultBudgetJpy = wholeYenOrNull(value.default_budget_jpy);
  const nativeTotals = parseNativeTotals(value.native_totals);
  const includedTransactionCount = wholeCount(value.included_transaction_count);
  const resolvedTransactionCount = wholeCount(value.resolved_transaction_count);
  const unresolvedTransactionCount = wholeCount(value.unresolved_transaction_count);
  const budgetSource = value.budget_source === null ? null
    : value.budget_source === "own" || value.budget_source === "subcategories" ? value.budget_source : undefined;
  const asOf = typeof value.as_of === "string" && !Number.isNaN(Date.parse(value.as_of)) ? value.as_of : null;

  if (categoryId === undefined || categoryId === null || parentCategoryId === undefined
    || categoryName === null || categoryName === undefined || parentCategoryName === undefined
    || typeof value.is_archived !== "boolean" || nativeTotals === null
    || includedTransactionCount === null || resolvedTotalJpy === undefined
    || resolvedTransactionCount === null || unresolvedTransactionCount === null
    || ownBudgetJpy === undefined || budgetInEffectJpy === undefined || budgetSource === undefined
    || typeof value.budget_is_custom !== "boolean" || defaultBudgetJpy === undefined || asOf === null) return null;

  return {
    categoryId,
    parentCategoryId,
    categoryName,
    parentCategoryName,
    isArchived: value.is_archived,
    nativeTotals,
    includedTransactionCount,
    resolvedTotalJpy,
    resolvedTransactionCount,
    unresolvedTransactionCount,
    ownBudgetJpy,
    budgetInEffectJpy,
    budgetSource,
    budgetIsCustom: value.budget_is_custom,
    defaultBudgetJpy,
    asOf,
  };
}
