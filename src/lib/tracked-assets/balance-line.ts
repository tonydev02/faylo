import { multiplyDecimalAndRoundToInteger } from "../transactions/fx-decimal.ts";
import { percentOf } from "../percent.ts";
import type { TrackedAssetRateInput } from "./conversion.ts";
import { CALENDAR_DATE_PATTERN, CURRENCY_CODE_PATTERN } from "../validation-patterns.ts";

// Estimated net worth line (R1.2, #70; investments #108). Daily balances come from two owner-scoped RPCs:
// tracked_asset_daily_balances (bank and cash, one row per account per day from its opening date) and
// investment_account_daily_balances (one row per valued investment account per day from its first valuation). Every day
// is converted at today's rate per currency and each account is rounded to whole yen, the same rule as the total in
// conversion.ts, so the last point equals the card total. Pure: no I/O.

export type DailyBalanceRow = {
  accountId: string;
  accountKind: "bank" | "cash" | "investment";
  currencyCode: string;
  // The day the account joins the line: its opening date, or for an investment its first valuation's date (#108).
  openingAsOf: string;
  // Exact decimal string: the value the account brings in on that day, in its native currency. For bank and cash, the
  // immutable opening snapshot; for an investment, its first valuation (contributions never count).
  openingBalance: string;
  balanceDate: string;
  // Exact decimal string in the account's native currency.
  balance: string;
};

export type LinePoint = { date: string; jpyValue: string };

// jpyValue is the converted opening balance: what the account brought in when it joined.
export type AccountAdded = { accountId: string; date: string; jpyValue: string };

export type TrackedAssetLine = {
  days: number;
  startDate: string;
  endDate: string;
  // From the first day an included account has a balance in the window through today. Empty when none does.
  points: LinePoint[];
  // Accounts that joined inside (start, end]. An account on the starting day is already in the starting total.
  added: AccountAdded[];
  // Change over the window excluding the opening value of accounts that joined in it. Null when there are no points.
  // The percent is over the starting total and is null when that total is zero.
  change: { jpy: string; percent: string | null } | null;
};

export const TRACKED_ASSET_LINE_WINDOWS = [7, 30, 90] as const;
export const TRACKED_ASSET_LINE_HISTORY_DAYS = 90;

const JPY = "JPY";
const DECIMAL_PATTERN = /^-?(0|[1-9][0-9]*)(?:\.[0-9]+)?$/;

export function addDays(date: string, days: number): string {
  const time = Date.parse(`${date}T00:00:00Z`) + days * 86_400_000;
  return new Date(time).toISOString().slice(0, 10);
}

export function markerDates(line: TrackedAssetLine): string[] {
  return [...new Set(line.added.map((entry) => entry.date))].sort();
}

export function buildTrackedAssetLine(input: {
  rows: readonly DailyBalanceRow[];
  rates: readonly TrackedAssetRateInput[];
  today: string;
  days: number;
  // Accounts left out of the card total (balance unavailable or rate missing). The line leaves them out too, so its
  // last point agrees with the total.
  excludedAccountIds?: readonly string[];
}): TrackedAssetLine {
  const excluded = new Set(input.excludedAccountIds ?? []);
  // Only a valid, non-JPY foreign rate is used. JPY is always the identity rate, as in conversion.ts.
  const rateByCurrency = new Map<string, string>([[JPY, "1"]]);
  for (const rate of input.rates) {
    if (!CURRENCY_CODE_PATTERN.test(rate.currencyCode) || rate.currencyCode === JPY) continue;
    rateByCurrency.set(rate.currencyCode, rate.rate);
  }

  const startDate = addDays(input.today, -input.days);
  const valueByDate = new Map<string, bigint>();
  const openingValueByAccount = new Map<string, { accountId: string; date: string; value: bigint }>();
  let firstDate: string | null = null;

  for (const entry of input.rows) {
    if (excluded.has(entry.accountId)) continue;
    const rate = CURRENCY_CODE_PATTERN.test(entry.currencyCode) ? rateByCurrency.get(entry.currencyCode) : undefined;
    if (rate === undefined) continue;
    const inWindow = entry.balanceDate >= startDate && entry.balanceDate <= input.today;
    if (inWindow) {
      const value = BigInt(multiplyDecimalAndRoundToInteger(entry.balance, rate));
      valueByDate.set(entry.balanceDate, (valueByDate.get(entry.balanceDate) ?? BigInt(0)) + value);
      if (firstDate === null || entry.balanceDate < firstDate) firstDate = entry.balanceDate;
    }
    const joinsInside = entry.openingAsOf > startDate && entry.openingAsOf <= input.today;
    if (joinsInside && !openingValueByAccount.has(entry.accountId)) {
      openingValueByAccount.set(entry.accountId, {
        accountId: entry.accountId,
        date: entry.openingAsOf,
        value: BigInt(multiplyDecimalAndRoundToInteger(entry.openingBalance, rate)),
      });
    }
  }

  if (firstDate === null) {
    return { days: input.days, startDate, endDate: input.today, points: [], added: [], change: null };
  }

  const points: LinePoint[] = [];
  for (let date = firstDate; date <= input.today; date = addDays(date, 1)) {
    points.push({ date, jpyValue: (valueByDate.get(date) ?? BigInt(0)).toString() });
  }

  const added = [...openingValueByAccount.values()]
    .sort((left, right) => left.date.localeCompare(right.date) || left.accountId.localeCompare(right.accountId));
  const openingTotal = added.reduce((sum, entry) => sum + entry.value, BigInt(0));
  const startValue = valueByDate.get(startDate) ?? BigInt(0);
  const endValue = valueByDate.get(input.today) ?? BigInt(0);
  const change = endValue - startValue - openingTotal;

  return {
    days: input.days,
    startDate,
    endDate: input.today,
    points,
    added: added.map((entry) => ({ accountId: entry.accountId, date: entry.date, jpyValue: entry.value.toString() })),
    change: { jpy: change.toString(), percent: percentOf(change, startValue) },
  };
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_DATE = (value: unknown): value is string => typeof value === "string" && CALENDAR_DATE_PATTERN.test(value)
  && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));

// Parses the investment RPC response (#108). Same rule: any malformed row rejects the whole response (null).
export function parseInvestmentDailyBalanceRows(value: unknown): DailyBalanceRow[] | null {
  if (!Array.isArray(value)) return null;
  const rows: DailyBalanceRow[] = [];
  for (const item of value) {
    if (typeof item !== "object" || item === null) return null;
    const record = item as Record<string, unknown>;
    if (typeof record.account_id !== "string" || !UUID_PATTERN.test(record.account_id)) return null;
    if (typeof record.currency_code !== "string" || !CURRENCY_CODE_PATTERN.test(record.currency_code)) return null;
    if (!ISO_DATE(record.joined_on) || !ISO_DATE(record.balance_date)) return null;
    if (typeof record.joining_balance !== "string" || !DECIMAL_PATTERN.test(record.joining_balance)) return null;
    if (typeof record.balance !== "string" || !DECIMAL_PATTERN.test(record.balance)) return null;
    rows.push({
      accountId: record.account_id,
      accountKind: "investment",
      currencyCode: record.currency_code,
      openingAsOf: record.joined_on,
      openingBalance: record.joining_balance,
      balanceDate: record.balance_date,
      balance: record.balance,
    });
  }
  return rows;
}

// Parses the bank and cash RPC response. Any malformed row rejects the whole response (null), so a partial line is never drawn.
export function parseDailyBalanceRows(value: unknown): DailyBalanceRow[] | null {
  if (!Array.isArray(value)) return null;
  const rows: DailyBalanceRow[] = [];
  for (const item of value) {
    if (typeof item !== "object" || item === null) return null;
    const record = item as Record<string, unknown>;
    if (typeof record.account_id !== "string" || !UUID_PATTERN.test(record.account_id)) return null;
    if (record.account_kind !== "bank" && record.account_kind !== "cash") return null;
    if (typeof record.currency_code !== "string" || !CURRENCY_CODE_PATTERN.test(record.currency_code)) return null;
    if (!ISO_DATE(record.opening_as_of) || !ISO_DATE(record.balance_date)) return null;
    if (typeof record.opening_balance !== "string" || !DECIMAL_PATTERN.test(record.opening_balance)) return null;
    if (typeof record.balance !== "string" || !DECIMAL_PATTERN.test(record.balance)) return null;
    rows.push({
      accountId: record.account_id,
      accountKind: record.account_kind,
      currencyCode: record.currency_code,
      openingAsOf: record.opening_as_of,
      openingBalance: record.opening_balance,
      balanceDate: record.balance_date,
      balance: record.balance,
    });
  }
  return rows;
}
