// Pure view model for one row of the Transactions list (#131). The list shows the native amount first and the JPY
// reference second, muted; markers for voided, corrected, pending and unconverted rows; and the category icon tile.
// Nothing here changes a financial value: it formats the record that the server already computed.
import { categoryIconFor, type CategoryIconKey } from "../categories/icons.ts";
import { categoryIconTint, type CategoryTint } from "../categories/tints.ts";
import { formatMoney } from "../accounts/money.ts";
import { NO_RATE_AVAILABLE, RATE_MISSING, RATE_PENDING } from "../missing-rate-labels.ts";
import { categoryPath, formatSignedAmount, formatTransactionAmount, formatTransactionDate } from "./presentation.ts";
import type { TransactionRecord } from "./repository.ts";

// The category as the list shows it: the name and saved icon from the categories table, and the parent when nested.
export type ListCategory = { name: string; icon: string | null; tint?: CategoryTint | null; parentName: string | null };

export type RowTile =
  | { kind: "category"; icon: CategoryIconKey; tint: CategoryTint }
  | { kind: "event"; name: "transfer" | "cardcheck" | "sliders" };

export type RowMarker = { text: string; tone: "muted" | "amber" };

export type TransactionListRow = {
  id: string;
  href: string;
  dateLabel: string;
  occurredOn: string;
  title: string;
  // The category path ("Dining out › Coffee") for income and expense; null for the other kinds.
  category: string | null;
  // The account or description line: "Main account", "Own-account transfer", "Paid from … · Credit card".
  account: string;
  tile: RowTile;
  voided: boolean;
  // Shows the Upcoming tag beside any marker (#231).
  upcoming: boolean;
  income: boolean;
  // The native amount, signed. Always first.
  primary: string;
  // The second line, muted: the JPY reference ("≈ ¥1,245"), or a transfer's received amount ("Received +$200.00").
  secondary: string | null;
  // The status or conversion marker under the title. Null when there is nothing to say.
  marker: RowMarker | null;
};

export function transactionTitle(record: TransactionRecord): string {
  if (record.kind === "transfer") {
    const [source, destination] = record.accountMovements;
    return source && destination ? `${source.accountName} → ${destination.accountName}` : "Own-account transfer";
  }
  if (record.kind === "balance_adjustment") return "Balance adjustment";
  return record.merchant ?? record.categoryName;
}

// The list's second line names the account only (#131 mockup). The payment method stays in the details.
function listAccountLabel(record: TransactionRecord): string {
  if (record.kind === "transfer") return "Own-account transfer";
  if (record.kind === "card_settlement" || record.kind === "balance_adjustment") return fundingLabel(record);
  if (record.fundingStatus === "unassigned") return "Unassigned · reconcile";
  if (record.fundingStatus === "credit_card") return "Credit card · no card balance tracked";
  return record.fundingAccountName ?? "Tracked account";
}

export function fundingLabel(record: TransactionRecord): string {
  if (record.kind === "card_settlement") return `Paid from ${record.fundingAccountName ?? "tracked account"} · ${record.paymentMethodName ?? "credit card"}`;
  if (record.kind === "transfer") {
    const [source, destination] = record.accountMovements;
    return source && destination ? `${source.accountName} → ${destination.accountName}` : "Two account movements";
  }
  if (record.kind === "balance_adjustment") return record.accountMovements[0]?.accountName ?? "Tracked account";
  if (record.fundingStatus === "unassigned") return "Unassigned · reconcile";
  if (record.fundingStatus === "credit_card") return `${record.paymentMethodName ?? "Credit card"} · no card balance tracked`;
  return `${record.fundingAccountName ?? "Tracked account"}${record.paymentMethodName ? ` · ${record.paymentMethodName}` : ""}`;
}

function isForeignEvent(record: TransactionRecord): boolean {
  return (record.kind === "income" || record.kind === "expense") && record.currencyCode !== null && record.currencyCode !== "JPY";
}

// Entered ahead of its date (#231): posted, and not in any balance or current figure yet. The same instant rule as the balances.
export function isUpcoming(record: Pick<TransactionRecord, "status" | "occurredAt">, asOf: string): boolean {
  return record.status === "posted" && Date.parse(record.occurredAt) > Date.parse(asOf);
}

// The JPY reference of a resolved foreign row, or the marker that says why there is none.
function conversion(record: TransactionRecord, today: string): { secondary: string | null; marker: RowMarker | null } {
  if (!isForeignEvent(record)) return { secondary: null, marker: null };
  if (record.reportingFx?.status === "resolved" && record.reportingFx.convertedAmountJpy !== null) {
    return { secondary: `≈ ${formatMoney(record.reportingFx.convertedAmountJpy, "JPY")}`, marker: null };
  }
  // #195 (P-029): one wording and colour for a missing rate. The three labels are the only ones shown for these states.
  if (record.occurredOn > today) return { secondary: null, marker: { text: RATE_PENDING, tone: "amber" } };
  if (record.reportingFx?.status === "unavailable") return { secondary: null, marker: { text: NO_RATE_AVAILABLE, tone: "amber" } };
  return { secondary: null, marker: { text: RATE_MISSING, tone: "amber" } };
}

// The icon and colour a category shows. Without its row (a failed read) both come from the name.
export function categoryAppearance(name: string, category: ListCategory | null): { icon: CategoryIconKey; tint: CategoryTint } {
  const icon = categoryIconFor(category ? { name: category.name, icon: category.icon } : { name, icon: null });
  return { icon, tint: category?.tint ?? categoryIconTint(icon) };
}

// "Food & Drinks › Lunch", or the recorded name when the category's row could not be read.
export function recordCategoryPath(record: TransactionRecord, category: ListCategory | null): string {
  return category ? categoryPath(category.name, category.parentName) : record.categoryName;
}

// The tile a row shows: its category icon, or the event icon for a move, card check or adjustment.
export function tileFor(record: TransactionRecord, category: ListCategory | null): RowTile {
  if (record.kind === "transfer") return { kind: "event", name: "transfer" };
  if (record.kind === "card_settlement") return { kind: "event", name: "cardcheck" };
  if (record.kind === "balance_adjustment") return { kind: "event", name: "sliders" };
  // A colour the owner chose wins; otherwise the icon's fixed colour (#199).
  return { kind: "category", ...categoryAppearance(record.categoryName, category) };
}

function primaryAmount(record: TransactionRecord): string {
  if (record.kind === "transfer") {
    const sent = record.accountMovements[0];
    return sent ? formatSignedAmount(sent.amount, sent.currencyCode) : "";
  }
  if (record.amount === null || record.currencyCode === null) return "";
  if (record.kind === "card_settlement") return formatTransactionAmount(record.amount, record.currencyCode, "card_settlement");
  return formatTransactionAmount(record.amount, record.currencyCode, record.kind);
}

export function transactionListRow(
  record: TransactionRecord,
  options: { href: string; today: string; asOf: string; category: ListCategory | null },
): TransactionListRow {
  const voided = record.status === "voided";
  const isEvent = record.kind !== "income" && record.kind !== "expense";
  const path = !isEvent && options.category ? categoryPath(options.category.name, options.category.parentName) : null;
  const { secondary: jpyReference, marker: conversionMarker } = conversion(record, options.today);

  let secondary = jpyReference;
  if (record.kind === "transfer") {
    const received = record.accountMovements[1];
    secondary = received ? `Received ${formatSignedAmount(received.amount, received.currencyCode)}` : null;
  }

  let marker: RowMarker | null = null;
  if (voided) marker = { text: record.correctedByTransactionId ? "Voided · corrected" : "Voided", tone: "muted" };
  else if (record.correctedFromTransactionId) marker = { text: "Correction · replaces a voided entry", tone: "muted" };
  else marker = conversionMarker;

  return {
    id: record.id,
    href: options.href,
    dateLabel: formatTransactionDate(record.occurredOn),
    occurredOn: record.occurredOn,
    title: transactionTitle(record),
    category: path,
    account: listAccountLabel(record),
    tile: tileFor(record, options.category),
    voided,
    upcoming: isUpcoming(record, options.asOf),
    income: record.kind === "income" && !voided,
    primary: primaryAmount(record),
    secondary,
    marker,
  };
}
