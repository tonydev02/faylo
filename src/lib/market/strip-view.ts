import { formatCount, formatMoney } from "../accounts/money.ts";
import { percentOf } from "../percent.ts";
import { isRateStale } from "../tracked-assets/conversion.ts";
import { multiplyDecimalAndRoundToInteger } from "../transactions/fx-decimal.ts";
import { formatSignedAmount } from "../transactions/presentation.ts";
import type { MarketPrices } from "./prices.ts";
import { MARKET_SOURCES } from "./sources.ts";

export type MarketChange = { direction: "up" | "down" | "none"; text: string; spoken: string };

export type MarketCell = {
  key: "exchange-rate" | "bitcoin" | "fund";
  label: string;
  // The source, then the date or time of the price, then what its change is measured over.
  meta: string[];
  stale: string | null;
  price: { text: string; change: MarketChange | null } | null;
  // Shown in the price's place when price is null.
  missing: string;
  detail: string | null;
};

export type MarketStripView = { kind: "unavailable" } | { kind: "cells"; cells: MarketCell[] };

// Bitcoin moves all day: a price older than this is not shown (owner decision, #272).
const BITCOIN_MAX_AGE_MS = 15 * 60_000;

// The labels are here so the loading strip shows the same ones.
export const MARKET_LABELS = [
  { key: "exchange-rate", label: "1 JPY in VND", source: MARKET_SOURCES.frankfurter.name },
  { key: "bitcoin", label: "Bitcoin", source: MARKET_SOURCES.bitbank.name },
  { key: "fund", label: "eMAXIS Slim All Country", source: MARKET_SOURCES.mufg.name },
] as const;

const SHORT_DATE = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

function shortDate(value: string): string {
  return SHORT_DATE.format(new Date(`${value}T00:00:00Z`));
}

function clockTime(at: number, timezone: string): string {
  const format = (timeZone: string) => new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone }).format(at);
  try {
    return format(timezone);
  } catch {
    return format("Asia/Tokyo");
  }
}

// percent has two decimals and a leading "-" when it falls.
function changeOf(percent: string, span: string): MarketChange {
  const size = percent.replace("-", "");
  if (!/[1-9]/.test(size)) return { direction: "none", text: `${size}%`, spoken: `no change in ${span}` };
  return percent.startsWith("-")
    ? { direction: "down", text: `−${size}%`, spoken: `down ${size}% in ${span}` }
    : { direction: "up", text: `+${size}%`, spoken: `up ${size}% in ${span}` };
}

// 159.95 -> "159.95", 161.3 -> "161.30", 1159.95 -> "1,159.95".
function twoDecimals(value: string): string {
  const hundredths = multiplyDecimalAndRoundToInteger(value, "100").padStart(3, "0");
  return `${formatCount(Number(hundredths.slice(0, -2)))}.${hundredths.slice(-2)}`;
}

// Pure: what the strip shows for these prices at this moment.
export function marketStripView(prices: MarketPrices, { today, timezone, now }: { today: string; timezone: string; now: number }): MarketStripView {
  const { exchangeRate, fund } = prices;
  const bitcoinJpy = prices.bitcoinJpy !== null && now - prices.bitcoinJpy.at <= BITCOIN_MAX_AGE_MS ? prices.bitcoinJpy : null;
  const bitcoinUsd = prices.bitcoinUsd !== null && now - prices.bitcoinUsd.at <= BITCOIN_MAX_AGE_MS ? prices.bitcoinUsd : null;
  if (exchangeRate === null && bitcoinJpy === null && bitcoinUsd === null && fund === null) return { kind: "unavailable" };

  const [rateLabel, bitcoinLabel, fundLabel] = MARKET_LABELS;
  const bitcoinChange = bitcoinJpy === null ? null : percentOf(BigInt(bitcoinJpy.last) - BigInt(bitcoinJpy.open), BigInt(bitcoinJpy.open));
  return {
    kind: "cells",
    cells: [
      {
        key: rateLabel.key,
        label: rateLabel.label,
        meta: exchangeRate === null ? [rateLabel.source] : [rateLabel.source, shortDate(exchangeRate.effectiveOn)],
        stale: exchangeRate !== null && isRateStale(exchangeRate.effectiveOn, today) ? "Stale rate" : null,
        price: exchangeRate === null ? null : { text: `${twoDecimals(exchangeRate.rate)} VND`, change: null },
        missing: "Rate unavailable",
        detail: exchangeRate === null ? null : `¥10,000 = ${formatMoney(multiplyDecimalAndRoundToInteger(exchangeRate.rate, "10000"), "VND")}`,
      },
      {
        key: bitcoinLabel.key,
        label: bitcoinLabel.label,
        meta: bitcoinJpy === null ? [bitcoinLabel.source] : [bitcoinLabel.source, clockTime(bitcoinJpy.at, timezone), "24h"],
        stale: null,
        price: bitcoinJpy === null ? null : { text: formatMoney(bitcoinJpy.last, "JPY"), change: bitcoinChange === null ? null : changeOf(bitcoinChange, "24 hours") },
        missing: "JPY price unavailable",
        detail: bitcoinUsd === null
          ? "USD price unavailable"
          : `$${formatCount(Number(multiplyDecimalAndRoundToInteger(bitcoinUsd.price, "1")))} · ${MARKET_SOURCES.coinbase.name}`,
      },
      {
        key: fundLabel.key,
        label: fundLabel.label,
        meta: fund === null ? [fundLabel.source] : [fundLabel.source, shortDate(fund.baseOn), "1 day"],
        stale: fund !== null && isRateStale(fund.baseOn, today) ? "Stale price" : null,
        // The percentage is the fund company's own published figure, not computed here.
        price: fund === null ? null : { text: formatMoney(fund.price, "JPY"), change: changeOf(fund.changePercent, "1 day") },
        missing: "Price unavailable",
        detail: fund === null ? null : fund.change === "0" ? formatMoney("0", "JPY") : formatSignedAmount(fund.change, "JPY"),
      },
    ],
  };
}
