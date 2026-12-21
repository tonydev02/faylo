import "server-only";

import { loadTrackedAssetRates } from "@/lib/tracked-assets/rate-refresh";
import type { TrackedAssetRateInput } from "@/lib/tracked-assets/conversion";
import { accountGain, type AccountGain } from "./gain.ts";
import { listInvestmentCosts, type InvestmentAccountState } from "./repository.ts";

// The JPY rates for the foreign currencies among the states, from the same rate source as Estimated net worth (#108).
// Empty when every account is in JPY; a failed rate read leaves foreign gains without their JPY reference.
async function loadGainRates(states: readonly InvestmentAccountState[], timezone: string): Promise<TrackedAssetRateInput[]> {
  const currencyCodes = [...new Set(states.map((state) => state.currencyCode).filter((code) => code !== "JPY"))];
  if (currencyCodes.length === 0) return [];
  return loadTrackedAssetRates({ currencyCodes, today: states[0].localToday, timezone });
}

// The gain of each given investment account (#109), keyed by account id. The costs are read at the as-of instant that the
// value read returned, so a value and its cost come from the same moment. Null when the costs could not be read, or one
// account has no cost row, so callers show no gain rather than a partial one.
export async function readInvestmentGains(
  ownerId: string,
  states: readonly InvestmentAccountState[],
  timezone: string,
): Promise<Map<string, AccountGain> | null> {
  if (states.length === 0) return new Map();
  const [costs, rates] = await Promise.all([
    listInvestmentCosts(ownerId, states[0].asOf),
    loadGainRates(states, timezone),
  ]);
  if (!costs.ok) return null;
  const gains = new Map<string, AccountGain>();
  for (const state of states) {
    if (!costs.value.has(state.accountId)) return null;
    gains.set(state.accountId, accountGain({
      currencyCode: state.currencyCode,
      value: state.hasValue ? state.balance : null,
      cost: costs.value.get(state.accountId) ?? null,
      rate: rates.find((rate) => rate.currencyCode === state.currencyCode)?.rate ?? null,
    }));
  }
  return gains;
}
