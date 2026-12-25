"use client";

import { useId, useRef, useState, useActionState, type MouseEvent } from "react";
import { voidTransactionAction } from "@/app/transactions/actions";
import type { TransactionFormState } from "@/lib/transactions/validation";
import { drawerFormSubmit, useRefusalFocus } from "@/components/ui/refusal-focus";
import { DrawerActionRow } from "@/components/ui/drawer-action-row";

// Void, inside the details drawer's disclosure (#133). Its reason is controlled, so a refused void keeps it (P-001).
// Cancel closes the disclosure without voiding.
export function VoidTransactionForm({ transactionId, returnTo = "/transactions" }: { transactionId: string; returnTo?: string }) {
  const [state, formAction, pending] = useActionState(voidTransactionAction, {} satisfies TransactionFormState);
  const formRef = useRef<HTMLFormElement>(null);
  useRefusalFocus(formRef, state);
  const submit = drawerFormSubmit(formAction);
  const [reason, setReason] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  // The action row sits beside the form, not inside it, so its containing block is the disclosure: the phone's sticky
  // row can then reach the sheet's bottom edge. The submit button names the form by id.
  const formId = useId();

  function closeDisclosure(event: MouseEvent<HTMLButtonElement>) {
    const details = event.currentTarget.closest("details");
    if (details) details.open = false;
  }

  return (
    <>
    <form className="transaction-drawer-form" data-draft-guard="true" data-draft-submit="true" id={formId} onSubmit={submit} ref={formRef}>
      {state.message && <p className="account-form-message" data-refusal-message role="alert" tabIndex={-1}>{state.message}</p>}
      <input name="returnTo" type="hidden" value={returnTo} />
      <input name="returnScrollTop" type="hidden" value="0" />
      <input name="transactionId" type="hidden" value={transactionId} />
      <div className="transaction-drawer-full">
        <label className="account-field-label" htmlFor="void-reason">Reason for voiding</label>
        <textarea className="account-field-control transaction-note-input" id="void-reason" maxLength={500} name="reason" onChange={(event) => setReason(event.currentTarget.value)} placeholder="Explain why this posted transaction is invalid" required value={reason} />
      </div>
      <label className="transaction-confirm-check">
        <input checked={confirmed} className="account-checkbox" name="confirmVoid" onChange={(event) => setConfirmed(event.currentTarget.checked)} required type="checkbox" value="on" />
        <span>I understand this keeps the original event in history but removes it from current balance and income/spending calculations.</span>
      </label>
    </form>
    <DrawerActionRow>
      <button className="cat-secondary-button" onClick={closeDisclosure} type="button">Cancel</button>
      <button className="transaction-danger-button" disabled={pending} form={formId} type="submit">{pending ? "Voiding transaction…" : "Void transaction"}</button>
    </DrawerActionRow>
    </>
  );
}
