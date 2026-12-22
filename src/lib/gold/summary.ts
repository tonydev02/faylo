import { formatOpeningDate } from "../accounts/presentation.ts";
import { formatMoney } from "../accounts/money.ts";
import { formatGrams, type GoldEntry, type GoldEntryKind, type StartingHoldingProblem } from "./ledger.ts";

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

// The Accounts list row's balance for a gold account (#110 review M1). A failed investment read, a missing value state, or a
// missing summary row means the state is unknown: the row then shows "Value unavailable", never "No price yet" or
// "No entries yet", which would be a claim the read could not support.
export type GoldRowDisplay = "unavailable" | "valued" | "no-price" | "no-entries";

export function goldRowDisplay(input: {
  investmentsUnavailable: boolean;
  hasState: boolean;
  valued: boolean;
  summary: GoldAccountSummary | undefined;
}): GoldRowDisplay {
  if (input.investmentsUnavailable || !input.hasState) return "unavailable";
  if (input.valued) return "valued";
  if (!input.summary) return "unavailable";
  return goldRowState(false, input.summary.entryCount > 0) as GoldRowDisplay;
}

// Which parts of the gold inspector show (#110 review S1). Until a starting holding exists the inspector shows only the
// Starting holding form (for an active account); the value block and the Entries list wait for it, and so does Add entry.
export function goldInspectorSections(input: { hasStarting: boolean; archived: boolean }): {
  valueBlock: boolean;
  startingForm: boolean;
  addEntry: boolean;
  entriesList: boolean;
} {
  return {
    valueBlock: input.hasStarting,
    startingForm: !input.archived && !input.hasStarting,
    addEntry: !input.archived && input.hasStarting,
    entriesList: input.hasStarting,
  };
}

// The message beside the date field when a save breaks the starting-holding rule (#110 decision B). Saving the starting
// holding itself after an entry names the first entry's date; any other entry dated before the start names the start.
export function startingSaveMessage(problem: StartingHoldingProblem, savedKind: GoldEntryKind, candidate: readonly GoldEntry[]): string {
  if (problem.kind === "missing") return "Add a starting holding before other entries.";
  if (savedKind === "starting") {
    const firstEntry = candidate
      .filter((entry) => entry.kind !== "starting")
      .reduce<string | null>((earliest, entry) => (earliest === null || entry.occurredOn < earliest ? entry.occurredOn : earliest), null);
    if (firstEntry !== null) return `The starting holding must be on or before the first entry (${formatOpeningDate(firstEntry)}).`;
  }
  return `Entries can't be dated before the starting holding (${formatOpeningDate(problem.startingOn)}).`;
}
