import "server-only";

import { createSupabaseServerClient } from "@/lib/auth/server";
import type { DailyCashFlowRow } from "@/lib/dashboard/cash-flow";
import { readLaterExpenses, type LaterExpense } from "@/lib/dashboard/later-expenses";
import { unresolvedCurrencyCodes, type UnresolvedRow } from "@/lib/dashboard/monthly-summary";
import { nextPeriodKey, previousPeriodKey } from "@/lib/dashboard/period-navigation";
import {
  DEFAULT_PERIOD_START_DAY,
  DEFAULT_PERIOD_START_SHIFT,
  PERIOD_START_DAY_MAX,
  PERIOD_START_DAY_MIN,
  parsePeriodStartShift,
  periodForLocalDate,
  type PeriodStartShift,
  type ReportingPeriod,
  type ReportingPeriodCandidate,
} from "@/lib/dashboard/reporting-period";
import { parseMonthlyBudgetInEffect, type MonthlyBudgetInEffect } from "@/lib/categories/budget-in-effect";
import { parseBudgetRefusal, type BudgetRefusal } from "@/lib/categories/budget-refusal";
import { listTransactions } from "@/lib/transactions/repository";
import { CALENDAR_DATE_PATTERN, MONTH_START_PATTERN } from "@/lib/validation-patterns";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DECIMAL_PATTERN = /^(0|[1-9][0-9]*)(?:\.[0-9]+)?$/;
const INTEGER_PATTERN = /^(0|[1-9][0-9]*)$/;
const TRANSACTION_KINDS: Record<"income" | "expense", true> = { income: true, expense: true };
const COVERAGE_STATUSES: Record<"fully_tracked" | "partial_account_coverage" | "insufficient_history", true> = {
  fully_tracked: true,
  partial_account_coverage: true,
  insufficient_history: true,
};

export type DashboardServiceResult<T> =
  | { ok: true; value: T }
  | { ok: false; kind: "unavailable" | "rejected"; field?: string }
  // The database refused a budget that would break the monthly budget rule (#145); the refusal carries the amounts.
  | { ok: false; kind: "refused"; refusal: BudgetRefusal };

// A save that the database refused for the rule, or that failed for another reason.
function budgetWriteFailure(error: unknown): DashboardServiceResult<null> {
  const refusal = parseBudgetRefusal(error as { code?: unknown; message?: unknown; details?: unknown });
  return refusal ? { ok: false, kind: "refused", refusal } : { ok: false, kind: "unavailable" };
}

export type MonthlyDashboardTotal = {
  monthStart: string;
  kind: "income" | "expense";
  currencyCode: string | null;
  totalAmount: string | null;
  transactionCount: number;
  resolvedJpyTotal: string | null;
  resolvedTransactionCount: number;
  unresolvedTransactionCount: number;
  includedTransactionCount: number;
  coverageStatus: "fully_tracked" | "partial_account_coverage" | "insufficient_history";
  comparableToPrevious: boolean;
  asOf: string;
};

// One category's totals for a period, per currency (the fields monthly_category_spending and monthly_category_income share).
export type MonthlyCategoryTotal = {
  categoryId: string;
  categoryName: string;
  parentCategoryName: string | null;
  currencyCode: string | null;
  nativeTotal: string | null;
  transactionCount: number;
  resolvedJpyTotal: string | null;
  resolvedTransactionCount: number;
  unresolvedTransactionCount: number;
  includedTransactionCount: number;
  asOf: string;
};

// Income per category (#130) has no budget.
export type MonthlyCategoryIncome = MonthlyCategoryTotal;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function safeCount(value: unknown): number | null {
  const text = typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? String(value)
    : typeof value === "string" ? value : "";
  if (!INTEGER_PATTERN.test(text)) return null;
  const count = Number(text);
  return Number.isSafeInteger(count) ? count : null;
}

function isTimestamp(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

function isMonthStart(value: string): boolean {
  return MONTH_START_PATTERN.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00.000Z`));
}

function parseMonthlyDashboardTotal(value: unknown): MonthlyDashboardTotal | null {
  if (!isObject(value)) return null;
  const row = value;
  if (typeof row.month_start !== "string" || !isMonthStart(row.month_start)
    || typeof row.transaction_kind !== "string" || !Object.hasOwn(TRANSACTION_KINDS, row.transaction_kind)
    || (row.currency_code !== null && (typeof row.currency_code !== "string" || !/^[A-Z]{3}$/.test(row.currency_code)))
    || (row.total_amount !== null && (typeof row.total_amount !== "string" || !DECIMAL_PATTERN.test(row.total_amount)))
    || (row.resolved_total_jpy !== null && (typeof row.resolved_total_jpy !== "string" || !INTEGER_PATTERN.test(row.resolved_total_jpy)))
    || typeof row.coverage_status !== "string" || !Object.hasOwn(COVERAGE_STATUSES, row.coverage_status)
    || typeof row.comparable_to_previous !== "boolean" || !isTimestamp(row.as_of)) return null;

  const transactionCount = safeCount(row.transaction_count);
  const resolvedTransactionCount = safeCount(row.resolved_transaction_count);
  const unresolvedTransactionCount = safeCount(row.unresolved_transaction_count);
  const includedTransactionCount = safeCount(row.included_transaction_count);
  if (transactionCount === null || resolvedTransactionCount === null || unresolvedTransactionCount === null
    || includedTransactionCount === null
    || (row.currency_code === null && (row.total_amount !== null || transactionCount !== 0))) return null;

  return {
    monthStart: row.month_start,
    kind: row.transaction_kind as "income" | "expense",
    currencyCode: row.currency_code as string | null,
    totalAmount: row.total_amount as string | null,
    transactionCount,
    resolvedJpyTotal: row.resolved_total_jpy as string | null,
    resolvedTransactionCount,
    unresolvedTransactionCount,
    includedTransactionCount,
    coverageStatus: row.coverage_status as MonthlyDashboardTotal["coverageStatus"],
    comparableToPrevious: row.comparable_to_previous,
    asOf: row.as_of,
  };
}

function parseMonthlyCategoryTotal(value: unknown): MonthlyCategoryTotal | null {
  if (!isObject(value)) return null;
  const row = value;
  if (typeof row.category_id !== "string" || !UUID_PATTERN.test(row.category_id)
    || typeof row.category_name !== "string"
    || (row.parent_category_name !== null && typeof row.parent_category_name !== "string")
    || (row.currency_code !== null && (typeof row.currency_code !== "string" || !/^[A-Z]{3}$/.test(row.currency_code)))
    || (row.native_total !== null && (typeof row.native_total !== "string" || !DECIMAL_PATTERN.test(row.native_total)))
    || (row.resolved_total_jpy !== null && (typeof row.resolved_total_jpy !== "string" || !INTEGER_PATTERN.test(row.resolved_total_jpy)))
    || !isTimestamp(row.as_of)) return null;

  const transactionCount = safeCount(row.transaction_count);
  const resolvedTransactionCount = safeCount(row.resolved_transaction_count);
  const unresolvedTransactionCount = safeCount(row.unresolved_transaction_count);
  const includedTransactionCount = safeCount(row.included_transaction_count);
  if (transactionCount === null || resolvedTransactionCount === null || unresolvedTransactionCount === null
    || includedTransactionCount === null
    || (row.currency_code === null && (row.native_total !== null || transactionCount !== 0))) return null;

  return {
    categoryId: row.category_id,
    categoryName: row.category_name,
    parentCategoryName: row.parent_category_name as string | null,
    currencyCode: row.currency_code as string | null,
    nativeTotal: row.native_total as string | null,
    transactionCount,
    resolvedJpyTotal: row.resolved_total_jpy as string | null,
    resolvedTransactionCount,
    unresolvedTransactionCount,
    includedTransactionCount,
    asOf: row.as_of,
  };
}

function parseMonthlyCategoryIncome(value: unknown): MonthlyCategoryIncome | null {
  return parseMonthlyCategoryTotal(value);
}

export async function listMonthlyDashboardTotals(
  ownerId: string,
  monthStart: string,
  monthCount = 6,
): Promise<DashboardServiceResult<MonthlyDashboardTotal[]>> {
  if (!UUID_PATTERN.test(ownerId) || !isMonthStart(monthStart) || !Number.isInteger(monthCount) || monthCount < 1 || monthCount > 12) {
    return { ok: false, kind: "rejected" };
  }
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("monthly_dashboard_totals", {
      p_month_start: monthStart,
      p_month_count: monthCount,
    });
    if (error || !Array.isArray(data)) return { ok: false, kind: "unavailable" };
    const rows = data.map(parseMonthlyDashboardTotal);
    if (rows.some((row) => row === null)) return { ok: false, kind: "unavailable" };
    return { ok: true, value: rows as MonthlyDashboardTotal[] };
  } catch {
    return { ok: false, kind: "unavailable" };
  }
}

// The income each income category received in the period (#130), read with the same reporting rules as spending.
export async function listMonthlyCategoryIncome(
  ownerId: string,
  monthStart: string,
): Promise<DashboardServiceResult<MonthlyCategoryIncome[]>> {
  if (!UUID_PATTERN.test(ownerId) || !isMonthStart(monthStart)) return { ok: false, kind: "rejected" };
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("monthly_category_income", { p_month_start: monthStart });
    if (error || !Array.isArray(data)) return { ok: false, kind: "unavailable" };
    const rows = data.map(parseMonthlyCategoryIncome);
    if (rows.some((row) => row === null)) return { ok: false, kind: "unavailable" };
    return { ok: true, value: rows as MonthlyCategoryIncome[] };
  } catch {
    return { ok: false, kind: "unavailable" };
  }
}

function parseDailyCashFlow(value: unknown, period: ReportingPeriod): DailyCashFlowRow | null {
  if (!isObject(value)) return null;
  const row = value;
  if (typeof row.occurred_on !== "string" || !CALENDAR_DATE_PATTERN.test(row.occurred_on)
    || row.occurred_on < period.startOn || row.occurred_on > period.endOn
    || typeof row.transaction_kind !== "string" || !Object.hasOwn(TRANSACTION_KINDS, row.transaction_kind)
    || (row.resolved_total_jpy !== null && (typeof row.resolved_total_jpy !== "string" || !INTEGER_PATTERN.test(row.resolved_total_jpy)))) return null;

  const transactionCount = safeCount(row.transaction_count);
  const resolvedTransactionCount = safeCount(row.resolved_transaction_count);
  const unresolvedTransactionCount = safeCount(row.unresolved_transaction_count);
  if (transactionCount === null || resolvedTransactionCount === null || unresolvedTransactionCount === null) return null;
  return {
    date: row.occurred_on,
    kind: row.transaction_kind as "income" | "expense",
    transactionCount,
    resolvedJpyTotal: row.resolved_total_jpy as string | null,
    resolvedTransactionCount,
    unresolvedTransactionCount,
  };
}

function parseReportingPeriodCandidate(value: unknown): ReportingPeriodCandidate | null {
  if (!isObject(value)) return null;
  const period = parseReportingPeriod(value);
  const shift = parsePeriodStartShift(value.period_start_shift);
  if (period === null || !shift.ok || typeof value.period_start_day !== "number" || !Number.isSafeInteger(value.period_start_day)) return null;
  return { ...period, periodStartDay: value.period_start_day, periodStartShift: shift.value };
}

function parseReportingPeriod(value: unknown): ReportingPeriod | null {
  if (!isObject(value)) return null;
  const row = value;
  if (typeof row.period_key !== "string" || !isMonthStart(row.period_key)
    || typeof row.start_on !== "string" || !CALENDAR_DATE_PATTERN.test(row.start_on)
    || typeof row.end_on !== "string" || !CALENDAR_DATE_PATTERN.test(row.end_on)
    || row.end_on < row.start_on) return null;
  return { periodKey: row.period_key, startOn: row.start_on, endOn: row.end_on };
}

// The owner's most recent reporting periods, newest first and ending with the current period (#101).
export async function listReportingPeriods(
  ownerId: string,
  count = 12,
): Promise<DashboardServiceResult<ReportingPeriod[]>> {
  if (!UUID_PATTERN.test(ownerId) || !Number.isInteger(count) || count < 1 || count > 24) return { ok: false, kind: "rejected" };
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("reporting_periods", { p_count: count });
    if (error || !Array.isArray(data) || data.length === 0) return { ok: false, kind: "unavailable" };
    const periods = data.map(parseReportingPeriod);
    if (periods.some((period) => period === null)) return { ok: false, kind: "unavailable" };
    return { ok: true, value: periods as ReportingPeriod[] };
  } catch {
    return { ok: false, kind: "unavailable" };
  }
}

// The 12 periods after the current one, nearest first (#231).
export async function listUpcomingReportingPeriods(ownerId: string): Promise<DashboardServiceResult<ReportingPeriod[]>> {
  if (!UUID_PATTERN.test(ownerId)) return { ok: false, kind: "rejected" };
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("upcoming_reporting_periods");
    if (error || !Array.isArray(data) || data.length === 0) return { ok: false, kind: "unavailable" };
    const periods = data.map(parseReportingPeriod);
    if (periods.some((period) => period === null)) return { ok: false, kind: "unavailable" };
    return { ok: true, value: periods as ReportingPeriod[] };
  } catch {
    return { ok: false, kind: "unavailable" };
  }
}

// One period by key, for a month picked from outside the recent list (#101).
export async function getReportingPeriod(
  ownerId: string,
  periodKey: string,
): Promise<DashboardServiceResult<ReportingPeriod>> {
  if (!UUID_PATTERN.test(ownerId) || !isMonthStart(periodKey)) return { ok: false, kind: "rejected" };
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("reporting_period", { p_period_key: periodKey });
    const period = Array.isArray(data) && data.length === 1 ? parseReportingPeriod(data[0]) : null;
    if (error || period === null) return { ok: false, kind: "unavailable" };
    return { ok: true, value: period };
  } catch {
    return { ok: false, kind: "unavailable" };
  }
}

export async function listMonthlyDailyCashFlow(
  ownerId: string,
  period: ReportingPeriod,
): Promise<DashboardServiceResult<DailyCashFlowRow[]>> {
  if (!UUID_PATTERN.test(ownerId) || !isMonthStart(period.periodKey)) return { ok: false, kind: "rejected" };
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("monthly_daily_cash_flow", { p_month_start: period.periodKey });
    if (error || !Array.isArray(data)) return { ok: false, kind: "unavailable" };
    const rows = data.map((item) => parseDailyCashFlow(item, period));
    if (rows.some((row) => row === null)) return { ok: false, kind: "unavailable" };
    return { ok: true, value: rows as DailyCashFlowRow[] };
  } catch {
    return { ok: false, kind: "unavailable" };
  }
}

// The posted expenses dated after today through the period's last day (#282, #296): their amount, currency, category and the
// account that pays, set aside from the Daily allowance card at once. today is the owner's own date. The transactions table
// is read on its owner, status and date index; the account comes from its one entry (an embedded read).
export async function listLaterExpenses(ownerId: string, today: string, endOn: string): Promise<DashboardServiceResult<LaterExpense[]>> {
  if (!UUID_PATTERN.test(ownerId) || !CALENDAR_DATE_PATTERN.test(today) || !CALENDAR_DATE_PATTERN.test(endOn)) return { ok: false, kind: "rejected" };
  try {
    const supabase = await createSupabaseServerClient();
    const value = await readLaterExpenses({
      today,
      endOn,
      readPage: async ({ after, through, from, to }) => {
        const { data, count, error } = await supabase.from("transactions").select("amount::text, currency_code, category_id, account_entries(account_id)", { count: "exact" })
          .eq("user_id", ownerId).eq("status", "posted").eq("transaction_kind", "expense")
          .gt("occurred_on", after).lte("occurred_on", through)
          .order("id", { ascending: true }).range(from, to);
        return error || !Array.isArray(data) || count === null ? null : { rows: data, total: count };
      },
    });
    return value === null ? { ok: false, kind: "unavailable" } : { ok: true, value };
  } catch {
    return { ok: false, kind: "unavailable" };
  }
}

export async function saveCategoryBudget(
  ownerId: string,
  categoryId: string,
  monthStart: string,
  limitJpy: string,
): Promise<DashboardServiceResult<null>> {
  if (!UUID_PATTERN.test(ownerId) || !UUID_PATTERN.test(categoryId) || !isMonthStart(monthStart)) {
    return { ok: false, kind: "rejected" };
  }
  if (!INTEGER_PATTERN.test(limitJpy)) return { ok: false, kind: "rejected", field: "limitJpy" };
  try {
    const supabase = await createSupabaseServerClient();
    const { data: category, error: categoryError } = await supabase.from("categories")
      .select("id").eq("user_id", ownerId).eq("id", categoryId).eq("kind", "expense").is("archived_at", null).maybeSingle();
    if (categoryError) return { ok: false, kind: "unavailable" };
    if (!category) return { ok: false, kind: "rejected", field: "categoryId" };
    const { error } = await supabase.from("category_budgets").upsert({
      user_id: ownerId,
      category_id: categoryId,
      month_start: monthStart,
      limit_jpy: limitJpy,
    }, { onConflict: "user_id,month_start,category_id" });
    if (error) return budgetWriteFailure(error);
    return { ok: true, value: null };
  } catch {
    return { ok: false, kind: "unavailable" };
  }
}

// The owner's overall monthly budget in effect for one period, or null when there is none (#145). It is the month's own
// value, else the default for the month (#191).
export async function getMonthlyBudget(ownerId: string, periodKey: string): Promise<DashboardServiceResult<MonthlyBudgetInEffect | null>> {
  if (!UUID_PATTERN.test(ownerId) || !isMonthStart(periodKey)) return { ok: false, kind: "rejected" };
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("budgets_in_effect", { p_period_key: periodKey });
    if (error) return { ok: false, kind: "unavailable" };
    const budget = parseMonthlyBudgetInEffect(data, periodKey);
    if (budget === undefined) return { ok: false, kind: "unavailable" };
    return { ok: true, value: budget };
  } catch {
    return { ok: false, kind: "unavailable" };
  }
}

export async function saveMonthlyBudget(
  ownerId: string,
  periodKey: string,
  limitJpy: string,
): Promise<DashboardServiceResult<null>> {
  if (!UUID_PATTERN.test(ownerId) || !isMonthStart(periodKey)) return { ok: false, kind: "rejected" };
  if (!INTEGER_PATTERN.test(limitJpy)) return { ok: false, kind: "rejected", field: "limitJpy" };
  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.from("monthly_budgets").upsert({
      user_id: ownerId,
      period_key: periodKey,
      limit_jpy: limitJpy,
    }, { onConflict: "user_id,period_key" });
    if (error) return budgetWriteFailure(error);
    return { ok: true, value: null };
  } catch {
    return { ok: false, kind: "unavailable" };
  }
}

// "This month and later months" (#192): the default from this period on, and this period's own value removed, in one database
// call. A null categoryId is the overall budget. The function checks the owner and the category; P0002 is a category that is
// missing, archived or not an expense.
export async function saveBudgetThisAndLater(ownerId: string, categoryId: string | null, limitJpy: string): Promise<DashboardServiceResult<null>> {
  if (!UUID_PATTERN.test(ownerId) || (categoryId !== null && !UUID_PATTERN.test(categoryId))) return { ok: false, kind: "rejected" };
  if (!INTEGER_PATTERN.test(limitJpy)) return { ok: false, kind: "rejected", field: "limitJpy" };
  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.rpc("set_budget_this_and_later", { p_category_id: categoryId, p_limit_jpy: limitJpy });
    if (error) {
      if (error.code === "P0002") return { ok: false, kind: "rejected", field: "categoryId" };
      return budgetWriteFailure(error);
    }
    return { ok: true, value: null };
  } catch {
    return { ok: false, kind: "unavailable" };
  }
}

// "Reset to default" and "Remove budget" (#192): the function removes the month's own value and returns whether there was one.
// Nothing to remove is a success. It filters by the signed-in owner and accepts archived categories.
export async function removeMonthlyBudget(ownerId: string, periodKey: string): Promise<DashboardServiceResult<null>> {
  if (!UUID_PATTERN.test(ownerId) || !isMonthStart(periodKey)) return { ok: false, kind: "rejected" };
  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.rpc("remove_budget_override", { p_category_id: null, p_period_key: periodKey });
    if (error) return budgetWriteFailure(error);
    return { ok: true, value: null };
  } catch {
    return { ok: false, kind: "unavailable" };
  }
}

export async function removeCategoryBudget(
  ownerId: string,
  categoryId: string,
  monthStart: string,
): Promise<DashboardServiceResult<null>> {
  if (!UUID_PATTERN.test(ownerId) || !UUID_PATTERN.test(categoryId) || !isMonthStart(monthStart)) {
    return { ok: false, kind: "rejected" };
  }
  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.rpc("remove_budget_override", { p_category_id: categoryId, p_period_key: monthStart });
    if (error) return budgetWriteFailure(error);
    return { ok: true, value: null };
  } catch {
    return { ok: false, kind: "unavailable" };
  }
}

// Native currencies with an unresolved JPY conversion among the month's posted income and expenses (Details note only).
// Pages through the transaction history for the month; the counts that drive the figures come from monthly_dashboard_totals.
export async function listUnresolvedMonthlyCurrencies(
  ownerId: string,
  period: ReportingPeriod,
): Promise<DashboardServiceResult<string[]>> {
  if (!UUID_PATTERN.test(ownerId) || !isMonthStart(period.periodKey)) return { ok: false, kind: "rejected" };
  // Same economic cutoff as the totals: transactions whose occurred time is after now are pending and excluded.
  const asOf = new Date().toISOString();
  const rows: UnresolvedRow[] = [];
  const maxPages = 20;
  for (let page = 1; page <= maxPages; page += 1) {
    const result = await listTransactions(ownerId, { search: "", kind: "all", status: "posted", occurredFrom: period.startOn, occurredThrough: period.endOn, categoryId: "", accountId: "", missingJpyConversion: false }, page);
    if (!result.ok) return { ok: false, kind: "unavailable" };
    for (const record of result.value.rows) {
      rows.push({
        kind: record.kind,
        currencyCode: record.currencyCode,
        resolved: record.reportingFx?.status === "resolved",
        occurredAt: record.occurredAt,
      });
    }
    if (!result.value.hasMore) return { ok: true, value: unresolvedCurrencyCodes(rows, asOf) };
  }
  return { ok: false, kind: "unavailable" };
}

export type ReportingPeriodSettings = { startDay: number; shift: PeriodStartShift };

// The owner's reporting period settings (#101, #102). A missing preference row means the defaults.
export async function getReportingPeriodSettings(ownerId: string): Promise<DashboardServiceResult<ReportingPeriodSettings>> {
  if (!UUID_PATTERN.test(ownerId)) return { ok: false, kind: "rejected" };
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase
      .from("user_preferences")
      .select("period_start_day, period_start_shift")
      .eq("user_id", ownerId)
      .maybeSingle();
    if (error) return { ok: false, kind: "unavailable" };
    const startDay = data === null ? DEFAULT_PERIOD_START_DAY : data.period_start_day;
    const shift = data === null ? DEFAULT_PERIOD_START_SHIFT : data.period_start_shift;
    const parsedShift = parsePeriodStartShift(shift);
    if (typeof startDay !== "number" || !Number.isSafeInteger(startDay) || startDay < PERIOD_START_DAY_MIN || startDay > PERIOD_START_DAY_MAX || !parsedShift.ok) {
      return { ok: false, kind: "unavailable" };
    }
    return { ok: true, value: { startDay, shift: parsedShift.value } };
  } catch {
    return { ok: false, kind: "unavailable" };
  }
}

// Saves both settings through the owner-checked database upsert. The database validates the values again.
export async function saveReportingPeriodSettings(ownerId: string, settings: ReportingPeriodSettings): Promise<DashboardServiceResult<null>> {
  if (!UUID_PATTERN.test(ownerId) || !Number.isSafeInteger(settings.startDay) || settings.startDay < PERIOD_START_DAY_MIN || settings.startDay > PERIOD_START_DAY_MAX) {
    return { ok: false, kind: "rejected", field: "periodStartDay" };
  }
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("save_reporting_period_settings", {
      p_user_id: ownerId,
      p_period_start_day: settings.startDay,
      p_period_start_shift: settings.shift,
    });
    const saved = Array.isArray(data) && data.length === 1 ? data[0] : null;
    if (error || saved === null || saved.period_start_day !== settings.startDay || saved.period_start_shift !== settings.shift) {
      return { ok: false, kind: "unavailable" };
    }
    return { ok: true, value: null };
  } catch {
    return { ok: false, kind: "unavailable" };
  }
}

// The Settings preview candidates: today's period under each start day and shift option, resolved by the database.
export async function listReportingPeriodCandidates(ownerId: string): Promise<DashboardServiceResult<ReportingPeriodCandidate[]>> {
  if (!UUID_PATTERN.test(ownerId)) return { ok: false, kind: "rejected" };
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("reporting_period_preview");
    if (error || !Array.isArray(data)) return { ok: false, kind: "unavailable" };
    const candidates = data.map(parseReportingPeriodCandidate);
    if (candidates.some((candidate) => candidate === null)) return { ok: false, kind: "unavailable" };
    return { ok: true, value: candidates as ReportingPeriodCandidate[] };
  } catch {
    return { ok: false, kind: "unavailable" };
  }
}

// Years from now until a year ahead with no holiday rows (#102). Only read when the shift is on.
export async function getHolidayDataMissingYears(ownerId: string): Promise<DashboardServiceResult<number[]>> {
  if (!UUID_PATTERN.test(ownerId)) return { ok: false, kind: "rejected" };
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("holiday_data_missing_years");
    if (error || !Array.isArray(data) || !data.every((year) => Number.isSafeInteger(year))) return { ok: false, kind: "unavailable" };
    return { ok: true, value: data as number[] };
  } catch {
    return { ok: false, kind: "unavailable" };
  }
}

// The period key of the owner's earliest transaction (#196): the period control cannot go back further. A transaction
// date is mapped to its period by the start-day rule, then checked against the database bounds (reporting_period), so
// the business-day shift is respected. No transaction, or one in the current period or later, gives the current period.
export async function listEarliestPeriodKey(ownerId: string, currentPeriod: ReportingPeriod): Promise<DashboardServiceResult<string>> {
  if (!UUID_PATTERN.test(ownerId) || !isMonthStart(currentPeriod.periodKey)) return { ok: false, kind: "rejected" };
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.from("transactions").select("occurred_on")
      .eq("user_id", ownerId).order("occurred_on", { ascending: true }).limit(1);
    if (error || !Array.isArray(data)) return { ok: false, kind: "unavailable" };
    const first = data[0]?.occurred_on;
    if (first === undefined) return { ok: true, value: currentPeriod.periodKey };
    if (typeof first !== "string" || !CALENDAR_DATE_PATTERN.test(first)) return { ok: false, kind: "unavailable" };
    if (first >= currentPeriod.startOn) return { ok: true, value: currentPeriod.periodKey };
    const settings = await getReportingPeriodSettings(ownerId);
    if (!settings.ok) return { ok: false, kind: "unavailable" };
    let key = periodForLocalDate(first, settings.value.startDay).periodKey;
    // The start-day mapping can be one period off with the business-day shift; the database bounds decide.
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const bounds = await getReportingPeriod(ownerId, key);
      if (!bounds.ok) return { ok: false, kind: "unavailable" };
      if (first < bounds.value.startOn) key = previousPeriodKey(key);
      else if (first > bounds.value.endOn) key = nextPeriodKey(key);
      else return { ok: true, value: key };
    }
    return { ok: false, kind: "unavailable" };
  } catch {
    return { ok: false, kind: "unavailable" };
  }
}

// The keys, among the given period keys, that hold at least one transaction in their database bounds (#196). Any kind and
// status counts, so the same notion of "has transactions" as the earliest period. Each key is one bounds read and one count.
export async function listPeriodKeysWithTransactions(ownerId: string, periodKeys: readonly string[]): Promise<DashboardServiceResult<string[]>> {
  if (!UUID_PATTERN.test(ownerId) || periodKeys.some((key) => !isMonthStart(key))) return { ok: false, kind: "rejected" };
  try {
    const supabase = await createSupabaseServerClient();
    const checks = await Promise.all(periodKeys.map(async (key): Promise<{ key: string; hasTransactions: boolean } | null> => {
      const bounds = await getReportingPeriod(ownerId, key);
      if (!bounds.ok) return null;
      const { count, error } = await supabase.from("transactions").select("id", { count: "exact", head: true })
        .eq("user_id", ownerId).gte("occurred_on", bounds.value.startOn).lte("occurred_on", bounds.value.endOn);
      if (error || count === null) return null;
      return { key, hasTransactions: count > 0 };
    }));
    if (checks.some((check) => check === null)) return { ok: false, kind: "unavailable" };
    return { ok: true, value: checks.flatMap((check) => check?.hasTransactions ? [check.key] : []) };
  } catch {
    return { ok: false, kind: "unavailable" };
  }
}
