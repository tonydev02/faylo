import { sharePercent, type TrackedAssetAccountStatus, type TrackedAssetsView } from "./conversion.ts";

// Bank and Cash groups for the Dashboard Accounts table (R1.2, #69). Every number is read from the Tracked Assets view
// (#68) or derived with its sharePercent, so the table cannot drift from the Tracked assets card.

export type AccountTableRow = {
  id: string;
  name: string;
  kind: "bank" | "cash";
  currencyCode: string;
  nativeBalance: string | null;
  // Whole-yen value and share of the converted total; null when the account is not converted.
  jpyValue: string | null;
  sharePercent: string | null;
  status: TrackedAssetAccountStatus;
};

export type AccountTableGroup = {
  kind: "bank" | "cash";
  accountCount: number;
  // Distinct currencies held by the group's accounts, sorted.
  currencies: string[];
  // Null unless every account in the group converted: a partial sum would look like the whole group.
  jpyValue: string | null;
  sharePercent: string | null;
  // Converted accounts largest first, then unconverted accounts by name.
  rows: AccountTableRow[];
};

function compareRows(left: AccountTableRow, right: AccountTableRow): number {
  if ((left.jpyValue === null) !== (right.jpyValue === null)) return left.jpyValue === null ? 1 : -1;
  if (left.jpyValue !== null && right.jpyValue !== null && left.jpyValue !== right.jpyValue) {
    return BigInt(left.jpyValue) > BigInt(right.jpyValue) ? -1 : 1;
  }
  if (left.name !== right.name) return left.name.localeCompare(right.name);
  return left.id.localeCompare(right.id);
}

export function buildAccountTableGroups(view: TrackedAssetsView): AccountTableGroup[] {
  const total = view.total.jpyValue;
  return view.groups
    .filter((group) => group.accountCount > 0)
    .map((group) => {
      const rows = view.accounts
        .filter((account) => account.kind === group.kind)
        .map((account): AccountTableRow => ({
          id: account.id,
          name: account.name,
          kind: account.kind,
          currencyCode: account.currencyCode,
          nativeBalance: account.nativeBalance,
          jpyValue: account.jpyValue,
          sharePercent: account.sharePercent,
          status: account.status,
        }))
        .sort(compareRows);
      const complete = group.convertedCount === group.accountCount;
      const jpyValue = complete ? group.jpyValue : null;
      return {
        kind: group.kind,
        accountCount: group.accountCount,
        currencies: [...new Set(rows.map((row) => row.currencyCode))].sort(),
        jpyValue,
        sharePercent: jpyValue !== null && total !== null ? sharePercent(BigInt(jpyValue), BigInt(total)) : null,
        rows,
      };
    });
}
