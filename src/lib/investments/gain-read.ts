import "server-only";

import type { TrackedAssetRateInput } from "@/lib/tracked-assets/conversion";
import { accountGainsForAccounts, type AccountGain } from "./gain.ts";
import { listInvestmentCosts, type InvestmentAccountState } from "./repository.ts";

// The gain of each given investment account (#109), keyed by account id. The costs are read at the as-of instant that the
// value read returned, so a value and its cost come from the same moment. The rates are passed in: the caller makes the one
// rate read per render that net worth also uses (#109 review M1). Null when the costs could not be read, or one account has
// no cost row, so callers show no gain rather than a partial one.
export async function readInvestmentGains(
  ownerId: string,
  states: readonly InvestmentAccountState[],
  rates: readonly TrackedAssetRateInput[],
): Promise<Map<string, AccountGain> | null> {
  if (states.length === 0) return new Map();
  const costs = await listInvestmentCosts(ownerId, states[0].asOf);
  if (!costs.ok) return null;
  return accountGainsForAccounts(states, costs.value, rates);
}
