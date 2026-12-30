import { formatTransactionDate } from "./presentation.ts";
import { DEFAULT_STATUS_FILTER, isStatusFiltered } from "./status-filter.ts";
import type { TransactionFilterValues } from "./workspace-url.ts";

// One chip per applied listing filter. The search text is not a chip; it keeps its own search field.
export type TransactionFilterChipKey = "occurredRange" | "kind" | "status" | "category" | "account" | "missingJpyConversion";

// Display names of the applied category and account, from the owner's own lists. Missing means the id is unknown.
export type TransactionFilterChipNames = { category?: string | null; account?: string | null };

// The remove control's accessible name contains the visible label, so it can be found by voice or by name.
export type TransactionFilterChip = {
  key: TransactionFilterChipKey;
  label: string;
};

const KIND_LABELS: Record<string, string> = {
  expense: "Expenses",
  income: "Income",
  transfer: "Transfers",
  balance_adjustment: "Balance adjustments",
  card_settlement: "Card settlements",
};

const STATUS_LABELS: Record<string, string> = {
  all: "All",
  voided: "Voided",
};

function dateRangeLabel(from: string, through: string): string {
  if (from && through) {
    if (from.slice(0, 7) === through.slice(0, 7)) {
      const month = formatTransactionDate(from).split(" ")[0];
      return `${month} ${Number(from.slice(8))}–${Number(through.slice(8))}, ${from.slice(0, 4)}`;
    }
    return `${formatTransactionDate(from)}–${formatTransactionDate(through)}`;
  }
  if (from) return `From ${formatTransactionDate(from)}`;
  return `Through ${formatTransactionDate(through)}`;
}

// Chips for the applied values only, in a fixed order. The Filters badge shows the length of this list.
export function activeTransactionFilterChips(
  filters: TransactionFilterValues,
  names: TransactionFilterChipNames = {},
): TransactionFilterChip[] {
  const chips: TransactionFilterChip[] = [];
  if (filters.occurredFrom || filters.occurredThrough) {
    chips.push({
      key: "occurredRange",
      label: dateRangeLabel(filters.occurredFrom, filters.occurredThrough),
    });
  }
  if (filters.kind !== "all") {
    chips.push({ key: "kind", label: `Type: ${KIND_LABELS[filters.kind] ?? filters.kind}` });
  }
  if (isStatusFiltered(filters.status)) {
    chips.push({ key: "status", label: `Status: ${STATUS_LABELS[filters.status] ?? filters.status}` });
  }
  if (filters.categoryId) {
    chips.push({ key: "category", label: names.category ? `Category: ${names.category}` : "Unknown category" });
  }
  if (filters.accountId) {
    chips.push({ key: "account", label: names.account ? `Account: ${names.account}` : "Unknown account" });
  }
  if (filters.missingJpyConversion) {
    chips.push({ key: "missingJpyConversion", label: "Missing JPY conversion" });
  }
  return chips;
}

// Applied values with one chip's filter removed. Other applied values, including search, are kept.
export function removeTransactionFilterChip(filters: TransactionFilterValues, key: TransactionFilterChipKey): TransactionFilterValues {
  switch (key) {
    case "occurredRange":
      return { ...filters, occurredFrom: "", occurredThrough: "" };
    case "kind":
      return { ...filters, kind: "all" };
    case "status":
      return { ...filters, status: DEFAULT_STATUS_FILTER };
    case "category":
      return { ...filters, categoryId: "" };
    case "account":
      return { ...filters, accountId: "" };
    case "missingJpyConversion":
      return { ...filters, missingJpyConversion: false };
  }
}

// Clear all removes every chip filter, back to posted entries only (#281). The search text has its own field and is kept.
export function clearTransactionFilterChips(filters: TransactionFilterValues): TransactionFilterValues {
  return {
    ...filters,
    kind: "all",
    status: DEFAULT_STATUS_FILTER,
    occurredFrom: "",
    occurredThrough: "",
    categoryId: "",
    accountId: "",
    missingJpyConversion: false,
  };
}
