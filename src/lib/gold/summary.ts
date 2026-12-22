import { formatMoney } from "../accounts/money.ts";
import { formatGrams, type GoldEntryKind } from "./ledger.ts";

// Pure gold account summary rules (#110 review items 4 to 6). The summary is one owner-scoped row per gold account, read by
// gold_account_summaries: the grams held on a day and the number of entries. It is read only for these two facts, never
// for every entry.

export type GoldAccountSummary = {
  accountId: string;
  gramsHeld: string;
  entryCount: number;
};

// Grams as the Accounts list and the Dashboard show them: "60 g", "1.5 g", "0 g".
export function goldGramsLabel(gramsHeld: string): string {
  return `${formatGrams(gramsHeld)} g`;
}

// Whether a gold account has any entry, which decides its note or row wording. When the summary read failed the answer is
// unknown, so it counts as having entries: the wording is then "no price yet", never "no entries yet".
export function goldHasEntries(summaries: readonly GoldAccountSummary[] | null, accountId: string): boolean {
  if (summaries === null) return true;
  return summaries.some((summary) => summary.accountId === accountId && summary.entryCount > 0);
}

// The Accounts list row's balance state for a gold account: a value, entries with no price yet, or no entries at all.
export function goldRowState(hasValue: boolean, hasEntries: boolean): "valued" | "no-price" | "no-entries" {
  if (hasValue) return "valued";
  return hasEntries ? "no-price" : "no-entries";
}

// The paid text of a starting holding or a buy in the Entries list (#110 review item 3): "paid ¥550,000", or "no total paid"
// when the owner left the total blank. A sell or a price update has none.
export function goldPaidText(kind: GoldEntryKind, totalPaid: string | null): string | null {
  if (kind !== "starting" && kind !== "buy") return null;
  return totalPaid === null ? "no total paid" : `paid ${formatMoney(totalPaid, "JPY")}`;
}
