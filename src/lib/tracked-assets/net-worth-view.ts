import { goldHasEntries, type GoldAccountSummary } from "../gold/summary.ts";
import { convertTrackedAssets, isNetWorthAccount, type TrackedAssetRateInput, type TrackedAssetsView } from "./conversion.ts";
import { buildNetWorthAccounts, type InvestmentValueRead, type NetWorthSetupAccount } from "./net-worth-accounts.ts";

// The one Estimated net worth view (#68, #108, #110). The Dashboard card and the Accounts list both build it here from the
// same reads, so their total, notes, exclusions and per-account conversions cannot drift apart.

export type NetWorthViewInput = {
  accounts: readonly NetWorthSetupAccount[];
  // The investment value read (#107): null when it failed, so no total is shown rather than one without investments.
  investmentStates: readonly InvestmentValueRead[] | null;
  // The gold summaries (#110): grams held and entry count per gold account; null when the read failed.
  goldSummaries: readonly GoldAccountSummary[] | null;
  rates: readonly TrackedAssetRateInput[];
  // The owner's local date.
  today: string;
};

export function buildNetWorthView(input: NetWorthViewInput): TrackedAssetsView {
  const setup = input.accounts.map((account): NetWorthSetupAccount => (account.accountKind === "gold"
    ? {
      ...account,
      hasEntries: goldHasEntries(input.goldSummaries, account.id),
      grams: input.goldSummaries?.find((summary) => summary.accountId === account.id)?.gramsHeld ?? null,
    }
    : account));
  const netWorth = buildNetWorthAccounts(setup, input.investmentStates);
  return convertTrackedAssets({
    accounts: netWorth.accounts,
    rates: input.rates,
    today: input.today,
    investmentsUnavailable: netWorth.investmentsUnavailable,
  });
}

// The currencies whose rates the view needs: every included account's, then every investment's, each once, first-seen order.
export function netWorthRateCurrencyCodes(
  accounts: readonly { status: "active" | "archived"; includeInAssets: boolean; currencyCode: string }[],
  investmentCurrencyCodes: readonly string[],
): string[] {
  return [...new Set([
    ...accounts.filter((account) => isNetWorthAccount(account)).map((account) => account.currencyCode),
    ...investmentCurrencyCodes,
  ])];
}
