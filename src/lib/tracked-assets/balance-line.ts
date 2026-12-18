import { multiplyDecimalAndRoundToInteger } from "../transactions/fx-decimal.ts";
import { sharePercent, type TrackedAssetRateInput } from "./conversion.ts";

// Tracked Assets line (R1.2, #70). Daily balances come from the owner-scoped RPC tracked_asset_daily_balances, one row
// per included account per owner-local day on or after its opening date. Every day is converted at today's rate per
// currency and each account is rounded to whole yen, the same rule as the total in conversion.ts, so the last point
// equals the card total. Pure: no I/O.

export type DailyBalanceRow = {
  accountId: string;
  accountKind: "bank" | "cash";
  currencyCode: string;
  openingAsOf: string;
  balanceDate: string;
  // Exact decimal string in the account's native currency.
  balance: string;
};

export type LinePoint = { date: string; jpyValue: string };

export type AccountAdded = { accountId: string; date: string; jpyValue: string };

export type TrackedAssetLine = {
  days: number;
  startDate: string;
  endDate: string;
  points: LinePoint[];
  // Accounts that joined inside the period, excluding the starting day (they are part of the starting total).
  added: AccountAdded[];
  // Change over the period, excluding value that joined in the period. Null percent when the starting total is zero.
  change: { jpy: string; percent: string | null } | null;
};

export const TRACKED_ASSET_LINE_WINDOWS = [7, 30, 90] as const;
export const TRACKED_ASSET_LINE_HISTORY_DAYS = 90;

const JPY = "JPY";
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const DECIMAL_PATTERN = /^-?(0|[1-9][0-9]*)(?:\.[0-9]+)?$/;

export function addDays(date: string, days: number): string {
  const time = Date.parse(`${date}T00:00:00Z`) + days * 86_400_000;
  return new Date(time).toISOString().slice(0, 10);
}

export function buildTrackedAssetLine(input: {
  rows: readonly DailyBalanceRow[];
  rates: readonly TrackedAssetRateInput[];
  today: string;
  days: number;
}): TrackedAssetLine {
  const rateByCurrency = new Map<string, string>([[JPY, "1"]]);
  for (const rate of input.rates) rateByCurrency.set(rate.currencyCode, rate.rate);

  const startDate = addDays(input.today, -input.days);
  const dates: string[] = [];
  for (let offset = 0; offset <= input.days; offset += 1) dates.push(addDays(startDate, offset));

  const valueByAccountDay = new Map<string, bigint>();
  const jpyByDate = new Map<string, bigint>();
  for (const entry of input.rows) {
    const rate = rateByCurrency.get(entry.currencyCode);
    if (rate === undefined) continue;
    const value = BigInt(multiplyDecimalAndRoundToInteger(entry.balance, rate));
    valueByAccountDay.set(`${entry.accountId}|${entry.balanceDate}`, value);
    jpyByDate.set(entry.balanceDate, (jpyByDate.get(entry.balanceDate) ?? BigInt(0)) + value);
  }

  const points = dates.map((date) => ({ date, jpyValue: (jpyByDate.get(date) ?? BigInt(0)).toString() }));
  const valueAt = (date: string) => jpyByDate.get(date) ?? BigInt(0);

  // Accounts that join after the starting day are added, not growth: their value on the joining day is removed.
  const joined = new Map<string, { accountId: string; date: string; value: bigint }>();
  for (const entry of input.rows) {
    if (entry.openingAsOf <= startDate || entry.openingAsOf > input.today || entry.balanceDate !== entry.openingAsOf) continue;
    const value = valueByAccountDay.get(`${entry.accountId}|${entry.balanceDate}`);
    if (value === undefined) continue;
    joined.set(entry.accountId, { accountId: entry.accountId, date: entry.openingAsOf, value });
  }
  const added = [...joined.values()].sort((left, right) => left.date.localeCompare(right.date) || left.accountId.localeCompare(right.accountId));
  const joinedValue = added.reduce((sum, entry) => sum + entry.value, BigInt(0));
  const startValue = valueAt(startDate);
  const change = valueAt(input.today) - startValue - joinedValue;
  const percent = startValue === BigInt(0) ? null : sharePercent(change, startValue);

  return {
    days: input.days,
    startDate,
    endDate: input.today,
    points,
    added: added.map((entry) => ({ accountId: entry.accountId, date: entry.date, jpyValue: entry.value.toString() })),
    change: { jpy: change.toString(), percent },
  };
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_DATE = (value: unknown): value is string => typeof value === "string" && DATE_PATTERN.test(value)
  && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));

// Parses the RPC response. Any malformed row rejects the whole response (null), so a partial line is never drawn.
export function parseDailyBalanceRows(value: unknown): DailyBalanceRow[] | null {
  if (!Array.isArray(value)) return null;
  const rows: DailyBalanceRow[] = [];
  for (const item of value) {
    if (typeof item !== "object" || item === null) return null;
    const record = item as Record<string, unknown>;
    if (typeof record.account_id !== "string" || !UUID_PATTERN.test(record.account_id)) return null;
    if (record.account_kind !== "bank" && record.account_kind !== "cash") return null;
    if (typeof record.currency_code !== "string" || !/^[A-Z]{3}$/.test(record.currency_code)) return null;
    if (!ISO_DATE(record.opening_as_of) || !ISO_DATE(record.balance_date)) return null;
    if (typeof record.balance !== "string" || !DECIMAL_PATTERN.test(record.balance)) return null;
    rows.push({
      accountId: record.account_id,
      accountKind: record.account_kind,
      currencyCode: record.currency_code,
      openingAsOf: record.opening_as_of,
      balanceDate: record.balance_date,
      balance: record.balance,
    });
  }
  return rows;
}
