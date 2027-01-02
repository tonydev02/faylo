import type { AccountAppearance } from "../accounts/tile.ts";
import { formatEffectiveBalance } from "../accounts/presentation.ts";
import type { CategoryIconKey } from "../categories/icons.ts";
import type { CategoryTint } from "../categories/tints.ts";
import { chooseAllowanceAccounts, isAllowanceAccount, type AllowanceAccount } from "./daily-allowance.ts";

// The panel where the owner ticks the accounts that count in Available balance (#296). Pure: the page builds the rows and
// the action reads the form; the React parts live in src/components/dashboard/allowance-accounts.tsx.

// The answer of saveAllowanceAccountsAction: a saved choice, or a refusal with the message to show.
export type AllowanceAccountsState = { kind?: "saved" | "error"; message?: string };

// An account as the setup read gives it: the card's fields, plus whether net worth counts it.
export type AllowanceAccountSource = AllowanceAccount & { includeInAssets: boolean };

// One row of the panel. balance is the text shown on the right; counts is whether the balance includes the account now.
export type AllowanceAccountRow = {
  id: string;
  name: string;
  kind: "bank" | "cash";
  currencyCode: string;
  balance: string;
  inNetWorth: boolean;
  icon: CategoryIconKey | null;
  tint: CategoryTint | null;
  counts: boolean;
};

export type AllowanceAccountsView = { rows: AllowanceAccountRow[]; picked: boolean };

// Every active bank and cash account, in the order given. counts and picked come from the same rule as the card, so the
// panel and the figure always agree. With no choice, or when the ticks fell back (archived), every row counts and picked is false.
export function allowanceAccountRows(
  accounts: readonly AllowanceAccountSource[],
  ticked: ReadonlySet<string>,
  appearances: ReadonlyMap<string, AccountAppearance> | null,
): AllowanceAccountsView {
  const chosen = chooseAllowanceAccounts(accounts, ticked);
  const counted = new Set(chosen.accounts.map((account) => account.id));
  const rows = accounts.filter(isAllowanceAccount).map((account): AllowanceAccountRow => ({
    id: account.id,
    name: account.name,
    kind: account.accountKind,
    currencyCode: account.currencyCode,
    balance: formatEffectiveBalance(account.balance, account.currencyCode),
    inNetWorth: account.includeInAssets,
    icon: appearances?.get(account.id)?.icon ?? null,
    tint: appearances?.get(account.id)?.tint ?? null,
    counts: counted.has(account.id),
  }));
  return { rows, picked: chosen.pickedCount !== null };
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Reads the form. "all" is null (every active bank and cash account counts). "some" is the ticked ids, at least one, all
// of them account ids. Anything else, including a file where a text field belongs, is undefined and is refused.
export function parseAllowanceChoice(formData: FormData): string[] | null | undefined {
  const mode = formData.get("mode");
  if (mode === "all") return null;
  if (mode !== "some") return undefined;
  const ids = formData.getAll("accountId");
  if (ids.length === 0) return undefined;
  if (!ids.every((id): id is string => typeof id === "string" && UUID_PATTERN.test(id))) return undefined;
  return ids;
}
