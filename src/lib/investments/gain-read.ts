import "server-only";

import { dateInTimezone } from "@/lib/transactions/presentation";
import type { TrackedAssetRateInput } from "@/lib/tracked-assets/conversion";
import { loadTrackedAssetRates } from "@/lib/tracked-assets/rate-refresh";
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
  // Gold accounts have no gain yet (#111), so this reads investment accounts only. A valued gold account still sits in the
  // Investments group: with no cost it hides the group gain (investmentGroupGainFor), it never shows a partial one.
  const investments = states.filter((state) => state.accountKind === "investment");
  if (investments.length === 0) return new Map();
  const costs = await listInvestmentCosts(ownerId, investments[0].asOf);
  if (!costs.ok) return null;
  return accountGainsForAccounts(investments, costs.value, rates);
}

// The inspector's gain for one investment account on an Accounts page (#109). It reads the cached rate only and never
// refreshes it (#109 review S1), so Accounts shows the rate the Dashboard last stored.
export async function readInspectorGain(
  ownerId: string,
  state: InvestmentAccountState,
  timezone: string,
): Promise<Map<string, AccountGain> | null> {
  const rates = await loadTrackedAssetRates({
    currencyCodes: [state.currencyCode],
    today: dateInTimezone(new Date(), timezone),
    timezone,
    refresh: false,
  });
  return readInvestmentGains(ownerId, [state], rates);
}
