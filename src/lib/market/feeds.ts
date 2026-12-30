import { expandDecimalExponent, isPositiveDecimal } from "../transactions/fx-decimal.ts";
import { preserveRateTokens } from "../transactions/fx-provider.ts";
import type { MarketSource } from "./sources.ts";

// The four public price feeds of the market strip (#272). Requests carry no key and nothing about the owner.
// Parsing is strict: anything unexpected is null ("unavailable"), never a zero or a guess. Prices stay decimal strings.
export type ExchangeRate = { rate: string; effectiveOn: string };
// open is the price 24 hours ago (bitbank public API documentation), at is the ticker's own time.
export type BitcoinJpy = { last: string; open: string; at: number };
export type BitcoinUsd = { price: string; at: number };
export type FundPrice = { price: string; change: string; changePercent: string; baseOn: string };

export type MarketFeed<Value> = {
  source: MarketSource;
  url: string;
  lifetimeMs: number;
  parse: (text: string, now: number) => Value | null;
};

export type FeedFailure = "timeout" | "network" | "http" | "invalid";

const REQUEST_TIMEOUT_MS = 1800;
const MAX_RESPONSE_LENGTH = 200_000;
const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const FUND_CODE = "0331418A";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

// A real calendar date that is not in the future. One day of slack covers sources and owners in different timezones.
function isPastOrToday(value: unknown, now: number): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(`${value}T00:00:00.000Z`);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value && time <= now + DAY_MS;
}

// A plain positive decimal whose whole part is between min and max. The ranges are wide on purpose: they stop nonsense, not news.
function isPriceBetween(value: unknown, min: number, max: number): value is string {
  if (typeof value !== "string" || !isPositiveDecimal(value)) return false;
  const whole = BigInt(value.split(".")[0]);
  return whole >= BigInt(min) && whole <= BigInt(max);
}

export const exchangeRateFeed: MarketFeed<ExchangeRate> = {
  source: "frankfurter",
  url: "https://api.frankfurter.dev/v2/rates?base=JPY&quotes=VND",
  lifetimeMs: HOUR_MS,
  parse(text, now) {
    const rows = parseJson(preserveRateTokens(text));
    if (!Array.isArray(rows) || rows.length !== 1) return null;
    const row: unknown = rows[0];
    if (!isRecord(row) || row.base !== "JPY" || row.quote !== "VND" || typeof row.rate !== "string" || !isPastOrToday(row.date, now)) return null;
    const rate = expandDecimalExponent(row.rate);
    return isPriceBetween(rate, 1, 10_000) ? { rate, effectiveOn: row.date } : null;
  },
};

export const bitcoinJpyFeed: MarketFeed<BitcoinJpy> = {
  source: "bitbank",
  url: "https://public.bitbank.cc/btc_jpy/ticker",
  lifetimeMs: MINUTE_MS,
  parse(text, now) {
    const body = parseJson(text);
    if (!isRecord(body) || body.success !== 1 || !isRecord(body.data)) return null;
    const { last, open, timestamp } = body.data;
    if (!isPriceBetween(last, 1_000, 100_000_000_000) || !isPriceBetween(open, 1_000, 100_000_000_000)) return null;
    // Yen prices are whole numbers on bitbank.
    if (last.includes(".") || open.includes(".")) return null;
    if (typeof timestamp !== "number" || !Number.isSafeInteger(timestamp) || timestamp <= 0 || timestamp > now + 5 * MINUTE_MS) return null;
    return { last, open, at: timestamp };
  },
};

export const bitcoinUsdFeed: MarketFeed<BitcoinUsd> = {
  source: "coinbase",
  url: "https://api.coinbase.com/v2/prices/BTC-USD/spot",
  lifetimeMs: MINUTE_MS,
  parse(text, now) {
    const body = parseJson(text);
    if (!isRecord(body) || !isRecord(body.data) || body.data.base !== "BTC" || body.data.currency !== "USD") return null;
    const { amount } = body.data;
    // Coinbase sends no time with the price, so the time of the answer is used.
    return isPriceBetween(amount, 10, 1_000_000_000) ? { price: amount, at: now } : null;
  },
};

export const fundPriceFeed: MarketFeed<FundPrice> = {
  source: "mufg",
  url: `https://developer.am.mufg.jp/fund_information_latest/association_fund_cd/${FUND_CODE}`,
  lifetimeMs: HOUR_MS,
  parse(text, now) {
    const body = parseJson(text);
    if (!isRecord(body) || !isRecord(body.result) || body.result.status !== 200 || !Array.isArray(body.datasets) || body.datasets.length !== 1) return null;
    const row: unknown = body.datasets[0];
    if (!isRecord(row) || row.association_fund_cd !== FUND_CODE) return null;
    const { base_date: baseDate, nav, cmp_prev_day: change, percentage_change: percent } = row;
    if (typeof baseDate !== "string" || !/^\d{8}$/.test(baseDate)) return null;
    const baseOn = `${baseDate.slice(0, 4)}-${baseDate.slice(4, 6)}-${baseDate.slice(6)}`;
    if (!isPastOrToday(baseOn, now)) return null;
    if (typeof nav !== "number" || !Number.isSafeInteger(nav) || nav < 100 || nav > 100_000_000) return null;
    if (typeof change !== "string" || !/^(?:0|-?[1-9]\d{0,8})$/.test(change) || Math.abs(Number(change)) >= nav) return null;
    const match = typeof percent === "string" ? /^(-?)(\d{1,2})(?:\.(\d{1,2}))?$/.exec(percent) : null;
    if (match === null) return null;
    const [, sign, whole, fraction = ""] = match;
    const isZero = !/[1-9]/.test(`${whole}${fraction}`);
    // The yen change and the percentage must point the same way.
    if (!isZero && (sign === "-") !== change.startsWith("-")) return null;
    if (!isZero && change === "0") return null;
    return { price: String(nav), change, changePercent: `${isZero ? "" : sign}${whole}.${fraction.padEnd(2, "0")}`, baseOn };
  },
};

export type FeedOptions = { fetcher?: typeof fetch; now?: () => number; timeoutMs?: number };

// One request, no retry: the strip is not worth a longer wait, and the next opening of the Dashboard asks again.
export async function readFeed<Value>(
  feed: MarketFeed<Value>,
  { fetcher = fetch, now = Date.now, timeoutMs = REQUEST_TIMEOUT_MS }: FeedOptions = {},
): Promise<{ ok: true; value: Value } | { ok: false; reason: FeedFailure }> {
  let text: string;
  try {
    // The time limit covers the whole answer, body included.
    const response = await fetcher(feed.url, { cache: "no-store", headers: { Accept: "application/json" }, signal: AbortSignal.timeout(timeoutMs) });
    if (!response.ok) return { ok: false, reason: "http" };
    text = await response.text();
  } catch (error) {
    return { ok: false, reason: error instanceof Error && error.name === "TimeoutError" ? "timeout" : "network" };
  }
  const value = text.length > MAX_RESPONSE_LENGTH ? null : feed.parse(text, now());
  return value === null ? { ok: false, reason: "invalid" } : { ok: true, value };
}
