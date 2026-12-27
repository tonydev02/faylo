import type { CategoryIconKey } from "../categories/icons.ts";
import type { CategoryTint } from "../categories/tints.ts";
import type { GoldAccountSummary } from "../gold/summary.ts";
import { buildNetWorthView } from "../tracked-assets/net-worth-view.ts";
import { buildAccountsListModel, type AccountListSource, type AccountListValueState, type AccountRowModel } from "./list-model.ts";
import { formatMoney } from "./money.ts";
import { withAppearance, type AccountAppearance } from "./tile.ts";

// What the account choosers of the money-entry forms show for an account (#234): its tile and its current balance, built by
// the Accounts list's own model so that the two always agree. A balance is never shown as a zero it does not have.
export type AccountDisplay = { icon: CategoryIconKey | null; tint: CategoryTint | null; balance: string };
export type AccountDisplays = Readonly<Record<string, AccountDisplay>>;

// The main balance text of an Accounts list row (RowBalance in accounts-list.tsx). Where the list shows a dash with "Value
// unavailable" under it, this is "Value unavailable".
export function accountBalanceText(row: AccountRowModel, valuesUnavailable: boolean): string {
  if (row.isGold) {
    if (row.goldState === "valued" && row.nativeAmount !== null) return formatMoney(row.nativeAmount, row.currencyCode);
    if (row.goldState === "no-price") return "No price yet";
    if (row.goldState === "no-entries") return "No entries yet";
    return "Value unavailable";
  }
  if (row.nativeAmount !== null) return formatMoney(row.nativeAmount, row.currencyCode);
  if (row.kind === "investment") return valuesUnavailable || row.conversion === "value-unavailable" ? "Value unavailable" : "No value yet";
  return "Not yet effective";
}

export function buildAccountDisplays(input: {
  accounts: readonly AccountListSource[];
  appearances: ReadonlyMap<string, AccountAppearance> | null;
  // null when the read failed.
  investmentStates: readonly AccountListValueState[] | null;
  goldSummaries: readonly GoldAccountSummary[] | null;
  today: string;
}): AccountDisplays {
  const { investmentStates, goldSummaries, today } = input;
  const accounts = withAppearance(input.accounts, input.appearances);
  // No rates: they convert a balance to yen, and the choosers show native balances only.
  const view = buildNetWorthView({ accounts, investmentStates, goldSummaries, rates: [], today });
  const model = buildAccountsListModel({ accounts, view, investmentStates, goldSummaries });
  return Object.fromEntries(model.groups.flatMap((group) => group.rows).map((row) => [
    row.id,
    { icon: row.icon, tint: row.tint, balance: accountBalanceText(row, investmentStates === null) },
  ]));
}
