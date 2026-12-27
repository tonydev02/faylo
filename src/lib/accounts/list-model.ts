import type { CategoryIconKey } from "../categories/icons.ts";
import type { CategoryTint } from "../categories/tints.ts";
import { goldRowDisplay, type GoldAccountSummary, type GoldRowDisplay } from "../gold/summary.ts";
import type { TrackedAssetAccountStatus, TrackedAssetNote, TrackedAssetsView } from "../tracked-assets/conversion.ts";

// Pure model of the Accounts list (#135, mockup artifacts/accounts/Accounts.html). The list shows what the Dashboard's
// Estimated net worth already computes: the total, each account's converted value, and the notes. Nothing here changes a
// rule. Groups: Bank & cash; Investments (investment and gold accounts); Other accounts, excluded from net worth; Archived.

export type AccountListSource = {
  id: string;
  name: string;
  accountKind: "bank" | "cash" | "investment" | "gold";
  currencyCode: string;
  // The ledger balance for bank, cash and investment accounts (an investment's ledger, not its value). Null for gold.
  balance: string | null;
  status: "active" | "archived";
  includeInAssets: boolean;
  asOf: string;
  openingAsOf: string;
  icon?: CategoryIconKey | null;
  tint?: CategoryTint | null;
};

// The investment value read (#107) that the rows and the total use. Gold accounts share it (#110).
export type AccountListValueState = {
  accountId: string;
  hasValue: boolean;
  balance: string | null;
  valuedOn: string | null;
  stale: boolean;
};

export type AccountGroupKey = "bank" | "investments" | "excluded" | "archived";

export type AccountRowModel = {
  id: string;
  name: string;
  kind: AccountListSource["accountKind"];
  currencyCode: string;
  // The owner's chosen tile (#233); null is automatic.
  icon: CategoryIconKey | null;
  tint: CategoryTint | null;
  group: AccountGroupKey;
  archived: boolean;
  // Active, but not marked Include in net worth.
  excluded: boolean;
  isGold: boolean;
  // The native amount shown: a bank or cash balance, or an investment or gold value. Null when there is none.
  nativeAmount: string | null;
  asOf: string;
  openingAsOf: string;
  // An investment with no value shows its ledger balance as a labelled figure, never as its value.
  ledgerBalance: string | null;
  // Investment and gold: the date of the value (or price), and whether it is over 30 days old.
  valueDate: string | null;
  stale: boolean;
  // Included accounts only: how the account converts. Null for excluded and archived accounts, which are not converted.
  conversion: TrackedAssetAccountStatus | null;
  // Whole yen, when converted.
  jpyValue: string | null;
  rateStale: boolean;
  // The effective date of the rate that converted the row (included, converted rows only).
  rateEffectiveOn: string | null;
  // Gold only: the row's state wording (a value, no price yet, no entries yet, or value unavailable).
  goldState: GoldRowDisplay | null;
  grams: string | null;
};

export type AccountGroupModel = {
  key: AccountGroupKey;
  title: string;
  rows: AccountRowModel[];
  count: number;
  // Sum of the converted members in whole yen; null when none converted (shown as a dash) and for the two groups that have none.
  subtotal: string | null;
  noValueCount: number;
};

export type AccountsListModel = {
  netWorth: {
    // Null when no total can be shown: no counted account, or the investment values could not be read.
    total: string | null;
    countedCount: number;
    includedCount: number;
    investmentsUnavailable: boolean;
    exclusions: TrackedAssetsView["exclusions"];
    notes: TrackedAssetNote[];
  };
  groups: AccountGroupModel[];
};

const GROUP_TITLES: Record<AccountGroupKey, string> = {
  bank: "Bank & cash",
  investments: "Investments",
  excluded: "Other accounts · excluded from net worth",
  archived: "Archived",
};
const GROUP_ORDER: AccountGroupKey[] = ["bank", "investments", "excluded", "archived"];

export function accountGroupKey(account: Pick<AccountListSource, "accountKind" | "status" | "includeInAssets">): AccountGroupKey {
  if (account.status === "archived") return "archived";
  if (!account.includeInAssets) return "excluded";
  return account.accountKind === "investment" || account.accountKind === "gold" ? "investments" : "bank";
}

export function buildAccountsListModel(input: {
  accounts: readonly AccountListSource[];
  view: TrackedAssetsView | null;
  // null when the investment value read failed.
  investmentStates: readonly AccountListValueState[] | null;
  goldSummaries: readonly GoldAccountSummary[] | null;
}): AccountsListModel {
  const { accounts, view, investmentStates, goldSummaries } = input;
  const investmentsUnavailable = investmentStates === null;
  const rows = accounts.map((account): AccountRowModel => {
    const group = accountGroupKey(account);
    const archived = account.status === "archived";
    const included = !archived && account.includeInAssets;
    const isValued = account.accountKind === "investment" || account.accountKind === "gold";
    const isGold = account.accountKind === "gold";
    const state = investmentStates?.find((candidate) => candidate.accountId === account.id);
    const viewRow = included ? view?.accounts.find((candidate) => candidate.id === account.id) : undefined;
    const summary = goldSummaries?.find((candidate) => candidate.accountId === account.id);
    const valued = Boolean(state && state.hasValue && state.balance !== null && state.valuedOn !== null);

    let nativeAmount: string | null;
    let valueDate: string | null;
    let stale: boolean;
    if (included) {
      nativeAmount = viewRow?.nativeBalance ?? null;
      valueDate = isValued ? viewRow?.valuedOn ?? null : null;
      stale = viewRow?.stale ?? false;
    } else if (isValued) {
      nativeAmount = valued && state ? state.balance : null;
      valueDate = valued && state ? state.valuedOn : null;
      stale = valued && state ? state.stale : false;
    } else {
      nativeAmount = account.balance;
      valueDate = null;
      stale = false;
    }

    return {
      id: account.id,
      name: account.name,
      kind: account.accountKind,
      currencyCode: account.currencyCode,
      icon: account.icon ?? null,
      tint: account.tint ?? null,
      group,
      archived,
      excluded: !archived && !account.includeInAssets,
      isGold,
      nativeAmount,
      asOf: account.asOf,
      openingAsOf: account.openingAsOf,
      ledgerBalance: account.accountKind === "investment" && nativeAmount === null ? account.balance : null,
      valueDate,
      stale,
      conversion: included ? viewRow?.status ?? "rate-missing" : null,
      jpyValue: included ? viewRow?.jpyValue ?? null : null,
      rateStale: included && viewRow?.rate?.stale === true,
      rateEffectiveOn: included ? viewRow?.rate?.effectiveOn ?? null : null,
      goldState: isGold
        ? goldRowDisplay({ investmentsUnavailable, hasState: state !== undefined, valued, summary })
        : null,
      grams: isGold ? summary?.gramsHeld ?? null : null,
    };
  });

  const groups: AccountGroupModel[] = GROUP_ORDER.flatMap((key): AccountGroupModel[] => {
    const members = rows.filter((row) => row.group === key);
    if (members.length === 0) return [];
    const converted = members.filter((row) => row.jpyValue !== null);
    const subtotal = key === "bank" || key === "investments"
      ? (converted.length === 0 ? null : converted.reduce((sum, row) => sum + BigInt(row.jpyValue ?? "0"), BigInt(0)).toString())
      : null;
    return [{
      key,
      title: GROUP_TITLES[key],
      rows: members,
      count: members.length,
      subtotal,
      noValueCount: members.filter((row) => row.conversion === "no-value").length,
    }];
  });

  const counted = view?.total.convertedCount ?? 0;
  const total = view === null || view.investmentsUnavailable || counted === 0 ? null : view.total.jpyValue;
  return {
    netWorth: {
      total,
      countedCount: counted,
      includedCount: view?.total.includedCount ?? 0,
      investmentsUnavailable: view?.investmentsUnavailable === true,
      exclusions: view?.exclusions ?? [],
      notes: view?.notes ?? [],
    },
    groups,
  };
}
