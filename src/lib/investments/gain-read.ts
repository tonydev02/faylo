import "server-only";

import { dateInTimezone } from "@/lib/transactions/presentation";
import type { TrackedAssetRateInput } from "@/lib/tracked-assets/conversion";
import { loadTrackedAssetRates } from "@/lib/tracked-assets/rate-refresh";
import { listGoldCosts } from "@/lib/gold/repository";
import type { GoldUnknownEntry } from "@/lib/gold/cost.ts";
import { accountGainsForAccounts, type AccountGain } from "./gain.ts";
import { listInvestmentCosts, type InvestmentAccountState } from "./repository.ts";

// The costs of the given investment and gold accounts (#109, #111), read at the as-of instant that the value read returned,
// so a value and its cost come from the same moment. Each kind has its own database read, started together. Null when a
// read failed, so callers show no gain rather than a partial one.
export type AccountCosts = {
  // Cost in the account currency per account id; null when the cost is unknown.
  costs: Map<string, string | null>;
  // The earliest entry that makes a gold account's cost unknown.
  unknownEntries: Map<string, GoldUnknownEntry>;
};

export async function readAccountCosts(
  ownerId: string,
  states: readonly InvestmentAccountState[],
): Promise<AccountCosts | null> {
  const investments = states.filter((state) => state.accountKind === "investment");
  const gold = states.filter((state) => state.accountKind === "gold");
  if (states.length === 0) return { costs: new Map(), unknownEntries: new Map() };
  const asOf = states[0].asOf;
  const [investmentCosts, goldCosts] = await Promise.all([
    investments.length > 0 ? listInvestmentCosts(ownerId, asOf) : null,
    gold.length > 0 ? listGoldCosts(ownerId, asOf) : null,
  ]);
  if (investmentCosts !== null && !investmentCosts.ok) return null;
  if (goldCosts !== null && !goldCosts.ok) return null;
  const costs = new Map<string, string | null>();
  const unknownEntries = new Map<string, GoldUnknownEntry>();
  for (const [accountId, cost] of investmentCosts?.ok ? investmentCosts.value : []) costs.set(accountId, cost);
  for (const [accountId, row] of goldCosts?.ok ? goldCosts.value : []) {
    costs.set(accountId, row.cost);
    if (row.unknownEntry !== null) unknownEntries.set(accountId, row.unknownEntry);
  }
  return { costs, unknownEntries };
}

// The gain of each given investment and gold account (#109, #111), keyed by account id. The rates are passed in: the caller
// makes the one rate read per render that net worth also uses (#109 review M1). Null when the costs could not be read, or
// one account has no cost row, so callers show no gain rather than a partial one.
export function investmentGainsFor(
  states: readonly InvestmentAccountState[],
  costs: AccountCosts,
  rates: readonly TrackedAssetRateInput[],
): Map<string, AccountGain> | null {
  return accountGainsForAccounts(states, costs.costs, rates, costs.unknownEntries);
}

export async function readInvestmentGains(
  ownerId: string,
  states: readonly InvestmentAccountState[],
  rates: readonly TrackedAssetRateInput[],
): Promise<Map<string, AccountGain> | null> {
  const costs = await readAccountCosts(ownerId, states);
  return costs === null ? null : investmentGainsFor(states, costs, rates);
}

// The inspector's gain for one investment or gold account on an Accounts page (#109, #111). It reads the cached rate only and
// never refreshes it (#109 review S1), so Accounts shows the rate the Dashboard last stored.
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
