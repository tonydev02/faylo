import { formatCount } from "../accounts/money.ts";

// The list's status filter (#281). Without a status in the address the list shows posted entries only; "all" is therefore
// an explicit value. This is the list's default, not "no filter": a read by id must pass status "all".
export type TransactionStatusFilter = "posted" | "voided" | "all";

export const DEFAULT_STATUS_FILTER: TransactionStatusFilter = "posted";

export function parseStatusFilter(value: string): TransactionStatusFilter {
  return value === "voided" || value === "all" ? value : DEFAULT_STATUS_FILTER;
}

// The address value. The default is left out.
export function statusFilterParameter(status: string): string | undefined {
  return isStatusFiltered(status) ? status : undefined;
}

// Whether the status is a choice of the owner's: it then has a chip.
export function isStatusFiltered(status: string): boolean {
  return status !== DEFAULT_STATUS_FILTER;
}

// The status that M counts in "Showing N of M", so that the N entries listed are always among the M.
export function countedRangeStatus(status: TransactionStatusFilter): TransactionStatusFilter {
  return status === "posted" ? "posted" : "all";
}

export function hiddenVoidedLabel(count: number): string | null {
  if (count < 1) return null;
  return `${formatCount(count)} voided ${count === 1 ? "entry" : "entries"} hidden`;
}
