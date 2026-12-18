"use client";

import { useActionState } from "react";
import { voidTransactionAction } from "@/app/transactions/actions";
import type { TransactionFormState } from "@/lib/transactions/validation";

export function VoidTransactionForm({ transactionId, returnTo = "/transactions" }: { transactionId: string; returnTo?: string }) {
  const [state, formAction, pending] = useActionState(voidTransactionAction, {} satisfies TransactionFormState);
  return (
    <form action={formAction} className="space-y-4" data-draft-guard="true" data-draft-submit="true">
      {state.message && <p className="account-form-message" role="alert">{state.message}</p>}
      <input name="returnTo" type="hidden" value={returnTo} />
      <input name="returnScrollTop" type="hidden" value="0" />
      <input name="transactionId" type="hidden" value={transactionId} />
      <div>
        <label className="account-field-label" htmlFor="void-reason">Reason for voiding</label>
        <textarea className="account-field-control min-h-24 resize-y py-3" id="void-reason" maxLength={500} name="reason" placeholder="Explain why this posted transaction is invalid" required />
      </div>
      <label className="flex min-h-11 cursor-pointer items-start gap-3 text-[13px] leading-5 text-muted">
        <input className="account-checkbox mt-0.5" name="confirmVoid" required type="checkbox" value="on" />
        <span>I understand this keeps the original event in history but removes it from current balance and income/spending calculations.</span>
      </label>
      <button className="inline-flex min-h-12 w-full items-center justify-center rounded-2xl border border-danger-line bg-danger-surface px-4 text-[14px] font-semibold text-danger-ink transition-colors hover:bg-danger-hover disabled:cursor-wait disabled:opacity-60 sm:w-auto" disabled={pending} type="submit">{pending ? "Voiding transaction…" : "Void transaction"}</button>
    </form>
  );
}
