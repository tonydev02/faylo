import "server-only";

import { createSupabaseServerClient } from "@/lib/auth/server";
import { refreshTrackedAssetRates, type FoundLookup } from "./rate-refresh-core.ts";
import type { TrackedAssetRateInput } from "./conversion.ts";

// Server wiring for the Tracked Assets rate refresh. The logic lives in rate-refresh-core.ts and is unit tested there.
// refresh: false reads the cached rates only, with no claim and no provider request. The Accounts pages use it, so they show
// the rate the Dashboard last stored (#109 review S1).
export async function loadTrackedAssetRates(input: {
  currencyCodes: readonly string[];
  today: string;
  timezone: string;
  refresh?: boolean;
}): Promise<TrackedAssetRateInput[]> {
  try {
    const supabase = await createSupabaseServerClient();
    return await refreshTrackedAssetRates({ currencyCodes: input.currencyCodes, today: input.today, timezone: input.timezone }, {
      // FAYLO_FX_PROVIDER_REFRESH=disabled is set by the browser runner and review captures so tests never call Frankfurter.
      refreshEnabled: input.refresh !== false && process.env.FAYLO_FX_PROVIDER_REFRESH !== "disabled",
      readLatestCachedRates: async (currencyCodes) => {
        const { data, error } = await supabase.rpc("get_latest_reporting_fx_rates", { p_base_currencies: [...currencyCodes] });
        if (error) throw error;
        return data;
      },
      claimDailyRefresh: async (currencyCode, claimOn) => {
        const { data, error } = await supabase.rpc("claim_daily_fx_rate_refresh", {
          p_base_currency: currencyCode,
          p_claim_on: claimOn,
        });
        if (error) throw error;
        return data === true;
      },
      recordObservations: async (currencyCode, lookup: FoundLookup) => {
        const { error } = await supabase.rpc("record_fx_rate_observations", {
          p_base_currency: currencyCode,
          p_requested_from: lookup.requestedFrom,
          p_requested_through: lookup.requestedThrough,
          p_fetched_at: lookup.fetchedAt,
          p_observations: lookup.observations.map((observation) => ({
            effective_on: observation.effectiveOn,
            rate: observation.rate,
            providers: observation.providers,
          })),
        });
        if (error) throw error;
      },
      fetch: (url, init) => fetch(url, init),
    });
  } catch {
    return [];
  }
}
