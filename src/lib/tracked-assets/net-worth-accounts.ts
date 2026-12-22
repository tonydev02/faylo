import type { TrackedAssetAccount } from "./conversion.ts";
import { isNetWorthAccount } from "./conversion.ts";

// Pure: joins the account setup with the investment value read (#107) into the accounts Estimated net worth converts
// (#108). An investment's amount is its value from that read, never its ledger contributions. A failed read is reported
// rather than skipped, so the caller can refuse to show a total that would leave investments out.

export type NetWorthSetupAccount = {
  id: string;
  name: string;
  accountKind: "bank" | "cash" | "investment" | "gold";
  currencyCode: string;
  balance: string | null;
  status: "active" | "archived";
  includeInAssets: boolean;
  // Gold only (#110): whether the account has any entry yet, which decides its note when it has no price.
  hasEntries?: boolean;
  // Gold only (#110 review item 5): the grams held today, as text.
  grams?: string | null;
};

// One investment account's value as read by investment_account_values. balance is the value plus later movements.
export type InvestmentValueRead = {
  accountId: string;
  hasValue: boolean;
  balance: string | null;
  valuedOn: string | null;
  stale: boolean;
};

export function buildNetWorthAccounts(
  accounts: readonly NetWorthSetupAccount[],
  values: readonly InvestmentValueRead[] | null,
): { accounts: TrackedAssetAccount[]; investmentsUnavailable: boolean } {
  const valueByAccount = new Map((values ?? []).map((value) => [value.accountId, value]));
  let investmentsUnavailable = false;

  const result = accounts.map((account): TrackedAssetAccount => {
    // Gold joins as an investment: the same value read, group, line and notes (#110), flagged for its own wording.
    const isGold = account.accountKind === "gold";
    const base = {
      id: account.id,
      name: account.name,
      accountKind: account.accountKind === "gold" ? "investment" as const : account.accountKind,
      currencyCode: account.currencyCode,
      status: account.status,
      includeInAssets: account.includeInAssets,
      ...(isGold ? { isGold: true, hasEntries: account.hasEntries === true, grams: account.grams ?? null } : {}),
    };
    if (account.accountKind === "bank" || account.accountKind === "cash") return { ...base, balance: account.balance };

    if (values === null) {
      if (isNetWorthAccount(account)) investmentsUnavailable = true;
      return { ...base, balance: null, valuedOn: null, stale: false };
    }
    const read = valueByAccount.get(account.id);
    if (!read || !read.hasValue || read.balance === null) {
      return { ...base, balance: null, valuedOn: null, stale: false };
    }
    return { ...base, balance: read.balance, valuedOn: read.valuedOn, stale: read.stale };
  });

  return { accounts: result, investmentsUnavailable };
}
