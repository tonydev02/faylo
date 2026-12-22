import { percentOf } from "../percent.ts";
import type { TrackedAssetAccountStatus, TrackedAssetsView } from "./conversion.ts";

// Bank, Cash and Investments groups for the Dashboard Accounts table (R1.2, #69; Investments #108). Every number is read
// from the net worth view (#68) or derived with percentOf, so the table cannot drift from the Estimated net worth card.

export type AccountTableRow = {
  id: string;
  name: string;
  kind: "bank" | "cash" | "investment";
  currencyCode: string;
  // For an investment, its current value; null when it has none.
  nativeBalance: string | null;
  // Whole-yen value and share of the converted total; null when the account is not converted.
  jpyValue: string | null;
  sharePercent: string | null;
  status: TrackedAssetAccountStatus;
  valuedOn: string | null;
  stale: boolean;
  // Gold rows are in the Investments group but have no gain yet (#111): a valued gold row hides the group gain until then.
  isGold: boolean;
  // Gold rows: the grams held, shown in the holdings cell (#110 review item 5).
  grams: string | null;
};

export type AccountTableGroup = {
  kind: "bank" | "cash" | "investment";
  accountCount: number;
  // Members left out of the group value because no rate or balance is available.
  excludedCount: number;
  // Investment accounts with no typed value yet (a subset of excludedCount).
  noValueCount: number;
  // Distinct currencies held by the group's accounts, sorted.
  currencies: string[];
  // Sum of the converted members, as #68 computes it; null only when no member converted.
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
          valuedOn: account.valuedOn,
          stale: account.stale,
          isGold: account.isGold,
          grams: account.grams,
        }))
        .sort(compareRows);
      const jpyValue = group.jpyValue;
      return {
        kind: group.kind,
        accountCount: group.accountCount,
        excludedCount: group.accountCount - group.convertedCount,
        noValueCount: view.accounts.filter((account) => account.kind === group.kind && account.status === "no-value").length,
        currencies: [...new Set(rows.map((row) => row.currencyCode))].sort(),
        jpyValue,
        sharePercent: jpyValue !== null && total !== null ? percentOf(BigInt(jpyValue), BigInt(total)) : null,
        rows,
      };
    });
}

// Rate strings as stored, without trailing zeros after the decimal point ("150.00" -> "150", "1.50" -> "1.5").
export function formatRateDecimal(rate: string): string {
  if (!rate.includes(".")) return rate;
  const trimmed = rate.replace(/0+$/, "");
  return trimmed.endsWith(".") ? trimmed.slice(0, -1) : trimmed;
}
