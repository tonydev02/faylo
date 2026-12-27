"use client";

import { useRouter } from "next/navigation";
import { hasUnsavedTransactionDraft } from "@/components/transactions/transaction-drawer";
import { DISCARD_MESSAGE } from "@/lib/forms/draft-rules";
import { CREATE_TYPE_OPTIONS, type CreateTypeValue } from "@/lib/transactions/create-types";

// The Transaction type choice of the add drawer (#133). Each type is its own URL (?create=<type>), so the form remounts
// for the new type. Changing it asks the discard prompt first when the current form has unsaved changes; a declined change
// keeps the type on screen, because the select is controlled by the URL.
export function TransactionTypeSelect({ value, hrefs }: { value: CreateTypeValue; hrefs: Record<CreateTypeValue, string> }) {
  const router = useRouter();

  function choose(next: string) {
    const option = CREATE_TYPE_OPTIONS.find((candidate) => candidate.value === next);
    if (!option || option.value === value) return;
    if (hasUnsavedTransactionDraft() && !window.confirm(DISCARD_MESSAGE)) return;
    router.push(hrefs[option.value], { scroll: false });
  }

  return (
    <div className="transaction-drawer-form transaction-type-field" data-draft-ignore="true">
      <label className="account-field-label" htmlFor="transaction-type">Transaction type</label>
      <select className="account-field-control" id="transaction-type" onChange={(event) => choose(event.currentTarget.value)} value={value}>
        {CREATE_TYPE_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
    </div>
  );
}
