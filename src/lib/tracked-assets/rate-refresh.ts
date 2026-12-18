import "server-only";

import { createSupabaseServerClient } from "@/lib/auth/server";
import { lookupFrankfurterRate, type FrankfurterLookup } from "@/lib/transactions/fx-provider";
import { dateInTimezone } from "@/lib/transactions/presentation";
import type { TrackedAssetRateInput } from "./conversion.ts";

// Dashboard budget for all Frankfurter requests together. A slow or failed request falls back to the cached rate.
export const FX_REFRESH_BUDGET_MS = 1500;

type CachedRate = { rate: string; effectiveOn: string; fetchedAt: string };

const CURRENCY_PATTERN = /^[A-Z]{3}$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function parseLatestRows(data: unknown): Map<string, CachedRate> {
  const latest = new Map<string, CachedRate>();
  if (!Array.isArray(data)) return latest;
  for (const row of data as Record<string, unknown>[]) {
    if (typeof row.base_currency !== "string" || !CURRENCY_PATTERN.test(row.base_currency)
      || typeof row.rate !== "string" || typeof row.effective_on !== "string" || !DATE_PATTERN.test(row.effective_on)
      || typeof row.fetched_at !== "string") continue;
    latest.set(row.base_currency, { rate: row.rate, effectiveOn: row.effective_on, fetchedAt: row.fetched_at });
  }
  return latest;
}

// Returns the latest rate per foreign currency for the Tracked Assets total. A currency with no usable rate is
// omitted, and the conversion then excludes it with its amount stated.
export async function loadTrackedAssetRates(input: {
  currencyCodes: readonly string[];
  today: string;
  timezone: string;
  fetcher?: typeof fetch;
}): Promise<TrackedAssetRateInput[]> {
  const codes = [...new Set(input.currencyCodes)].filter((code) => CURRENCY_PATTERN.test(code) && code !== "JPY").sort();
  if (codes.length === 0) return [];

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("get_latest_reporting_fx_rates", { p_base_currencies: codes });
    const latest = error ? new Map<string, CachedRate>() : parseLatestRows(data);

    const budget = AbortSignal.timeout(FX_REFRESH_BUDGET_MS);
    const baseFetch = input.fetcher ?? fetch;
    const budgetedFetch: typeof fetch = (url, init) => baseFetch(url, {
      ...init,
      signal: init?.signal ? AbortSignal.any([init.signal, budget]) : budget,
    });

    // A failed or slow refresh keeps the last cached rate and its date; a currency with none stays missing.
    const fallback = (code: string, cached: CachedRate | null): TrackedAssetRateInput | null =>
      cached === null ? null : { currencyCode: code, rate: cached.rate, effectiveOn: cached.effectiveOn };

    const resolved = await Promise.all(codes.map(async (code): Promise<TrackedAssetRateInput | null> => {
      const cached = latest.get(code) ?? null;
      const fetchedToday = cached !== null && dateInTimezone(new Date(cached.fetchedAt), input.timezone) === input.today;
      if (fetchedToday) return fallback(code, cached);

      // The claim is taken before the request, so a failed or slow request is not retried today.
      const { data: claimed, error: claimError } = await supabase.rpc("claim_daily_fx_rate_refresh", {
        p_base_currency: code,
        p_claim_on: input.today,
      });
      if (claimError || claimed !== true) return fallback(code, cached);

      const lookup: FrankfurterLookup = await lookupFrankfurterRate(code, input.today, { fetcher: budgetedFetch });
      if (lookup.kind !== "found") return fallback(code, cached);

      // Caching is best effort: the converted rate is used for this render even if the write fails.
      await supabase.rpc("record_fx_rate_observations", {
        p_base_currency: code,
        p_requested_from: lookup.requestedFrom,
        p_requested_through: lookup.requestedThrough,
        p_fetched_at: lookup.fetchedAt,
        p_observations: lookup.observations.map((observation) => ({
          effective_on: observation.effectiveOn,
          rate: observation.rate,
          providers: observation.providers,
        })),
      }).then(() => undefined, () => undefined);
      return { currencyCode: code, rate: lookup.selected.rate, effectiveOn: lookup.selected.effectiveOn };
    }));

    return resolved.filter((rate): rate is TrackedAssetRateInput => rate !== null);
  } catch {
    return [];
  }
}
