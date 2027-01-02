// Presentation rules for the Payment methods section (#165). No DOM or React here.
import type { PaymentMethodKind } from "@/lib/transactions/validation";

// The type words in the list (C2: sentence case, matching the type select). The select keeps "Other funded method".
const KIND_LABELS: Record<PaymentMethodKind, string> = {
  cash: "Cash",
  debit_card: "Debit card",
  credit_card: "Credit card",
  bank_transfer: "Bank transfer",
  other: "Other",
};

export function paymentMethodKindLabel(kind: PaymentMethodKind): string {
  return KIND_LABELS[kind];
}

// One line under a method's name: its type, then the linked account, or why there is none (F36).
export function paymentMethodMetaLine({ methodKind, accountName }: { methodKind: PaymentMethodKind; accountName: string | null }): string {
  const note = accountName ?? (methodKind === "credit_card" ? "no tracked liability" : "no linked account");
  return `${paymentMethodKindLabel(methodKind)} · ${note}`;
}

// The line under the active list when methods are archived (#290): hidden by default, and the same count once shown.
export function archivedMethodsLine(count: number, shown: boolean): string | null {
  if (count === 0) return null;
  const noun = count === 1 ? "payment method" : "payment methods";
  return shown ? `${count} archived ${noun}` : `${count} archived ${noun} hidden`;
}
