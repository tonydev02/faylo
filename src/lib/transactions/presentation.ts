import { formatMoney } from "../accounts/money.ts";
import type { ReportingFxSource } from "./fx-types";
import type { TransactionEventKind } from "./validation";

export function formatSignedAmount(amount: string, currencyCode: string): string {
  const negative = amount.startsWith("-");
  return `${negative ? "−" : "+"}${formatMoney(negative ? amount.slice(1) : amount, currencyCode)}`;
}

export function formatTransactionAmount(
  amount: string,
  currencyCode: string,
  kind: Exclude<TransactionEventKind, "transfer">,
): string {
  if (kind === "balance_adjustment") return formatSignedAmount(amount, currencyCode);
  return `${kind === "income" ? "+" : "−"}${formatMoney(amount, currencyCode)}`;
}

export function formatTransactionDate(value: string): string {
  return new Intl.DateTimeFormat("en-US", {
    day: "numeric",
    month: "short",
    timeZone: "UTC",
    year: "numeric",
  }).format(new Date(`${value}T00:00:00Z`));
}

// A missing owner zone shows "Unavailable" rather than a guessed zone. An invalid stored zone still falls back to Asia/Tokyo.
export function formatRecordingTime(value: string, timezone: string | null | undefined): string {
  if (!timezone) return "Unavailable";
  let resolvedTimezone = timezone;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: resolvedTimezone });
  } catch {
    resolvedTimezone = "Asia/Tokyo";
  }
  return new Intl.DateTimeFormat("en-US", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: resolvedTimezone,
  }).format(new Date(value));
}

export function dateInTimezone(now = new Date(), timezone = "Asia/Tokyo"): string {
  let resolvedTimezone = timezone;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: resolvedTimezone });
  } catch {
    resolvedTimezone = "Asia/Tokyo";
  }
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: resolvedTimezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

export function currentMonthLabel(now = new Date(), timezone = "Asia/Tokyo"): string {
  let resolvedTimezone = timezone;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: resolvedTimezone });
  } catch {
    resolvedTimezone = "Asia/Tokyo";
  }
  return new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: resolvedTimezone }).format(now);
}

export function categoryPath(categoryName: string, parentName: string | null): string {
  return parentName ? `${parentName} / ${categoryName}` : categoryName;
}

export function reportingSourceLabel(sourceKind: ReportingFxSource): string {
  if (sourceKind === "manual") return "Manual reporting override";
  if (sourceKind === "identity") return "JPY identity conversion";
  if (sourceKind === "frankfurter_blended") return "Frankfurter";
  return "No applied rate";
}

// Short form for the inspector rate line, where the full manual label would wrap on a phone.
export function rateSourceLabel(sourceKind: ReportingFxSource): string {
  if (sourceKind === "manual") return "Manual override";
  return reportingSourceLabel(sourceKind);
}

// Inspector rate line parts: "1 VND = 0.0062 JPY" and "Oct 30, 2026". The source label is rendered separately.
export function formatReportingRate(currencyCode: string, rateToJpy: string, rateEffectiveOn: string): { rate: string; effectiveDate: string } {
  return { rate: `1 ${currencyCode} = ${rateToJpy} JPY`, effectiveDate: formatTransactionDate(rateEffectiveOn) };
}
