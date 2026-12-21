import "server-only";

import { accountGainsById, type AccountGain } from "./gain.ts";
import { listInvestmentCostEntries, type InvestmentAccountState } from "./repository.ts";

// Reads the cost entries of the given investment accounts and maps each to its gain (#109). Returns null when the cost
// entries could not be read, so callers show no gain rather than a figure built on a partial cost.
export async function readInvestmentGains(
  ownerId: string,
  states: readonly InvestmentAccountState[],
  asOf: string,
): Promise<Map<string, AccountGain> | null> {
  const entries = await listInvestmentCostEntries(ownerId, states.map((state) => state.accountId));
  if (!entries.ok) return null;
  return accountGainsById(
    states.map((state) => ({
      accountId: state.accountId,
      currencyCode: state.currencyCode,
      investedSoFar: state.investedSoFar,
      investedSoFarOn: state.investedSoFarOn,
      value: state.hasValue ? state.balance : null,
    })),
    entries.value,
    asOf,
  );
}
