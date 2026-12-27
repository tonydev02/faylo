import "server-only";

import type { GoldAccountSummary } from "@/lib/gold/summary";
import type { InvestmentAccountState } from "@/lib/investments/repository";
import { loadTrackedAssetRates } from "@/lib/tracked-assets/rate-refresh";
import { buildNetWorthView, netWorthRateCurrencyCodes } from "@/lib/tracked-assets/net-worth-view";
import { buildAccountsListModel, type AccountsListModel } from "./list-model.ts";
import type { AccountWithAppearance } from "./repository";

// The Accounts list's model (#135) from the reads the pages already make. The rates are the cached ones only, as the
// Accounts inspector reads them (#109 review S1), so an Accounts page makes no provider request.
export async function readAccountsListModel(input: {
  accounts: AccountWithAppearance[];
  investmentStates: InvestmentAccountState[] | null;
  goldSummaries: GoldAccountSummary[] | null;
  timezone: string;
  today: string;
}): Promise<AccountsListModel> {
  const investmentStates = input.investmentStates;
  const rates = await loadTrackedAssetRates({
    currencyCodes: netWorthRateCurrencyCodes(input.accounts, (investmentStates ?? []).map((state) => state.currencyCode)),
    today: input.today,
    timezone: input.timezone,
    refresh: false,
  });
  const view = buildNetWorthView({
    accounts: input.accounts,
    investmentStates,
    goldSummaries: input.goldSummaries,
    rates,
    today: input.today,
  });
  return buildAccountsListModel({ accounts: input.accounts, view, investmentStates, goldSummaries: input.goldSummaries });
}
