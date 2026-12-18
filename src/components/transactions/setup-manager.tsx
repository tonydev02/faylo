"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { archivePaymentMethodAction, createPaymentMethodAction, renamePaymentMethodAction } from "@/app/transactions/actions";
import type { TrackedAccount } from "@/lib/accounts/repository";
import type { TransactionPaymentMethod } from "@/lib/transactions/repository";
import type { PaymentMethodFormState } from "@/lib/transactions/validation";

const INITIAL_METHOD_STATE: PaymentMethodFormState = {};
const METHOD_KINDS = [
  ["cash", "Cash"],
  ["debit_card", "Debit card"],
  ["credit_card", "Credit card"],
  ["bank_transfer", "Bank transfer"],
  ["other", "Other funded method"],
] as const;

function PaymentMethodCreateForm({ accounts }: { accounts: TrackedAccount[] }) {
  const [state, formAction, pending] = useActionState(createPaymentMethodAction, INITIAL_METHOD_STATE);
  const [methodKind, setMethodKind] = useState("cash");
  const activeAccounts = accounts.filter((account) => account.status === "active" && (account.accountKind === "bank" || account.accountKind === "cash"));
  const creditCard = methodKind === "credit_card";
  return (
    <form action={formAction} className="space-y-4" data-draft-guard="true" data-draft-key="create">
      {state.message && <p className="account-form-message" role="alert">{state.message}</p>}
      <div className="grid gap-4 sm:grid-cols-3">
        <div>
          <label className="account-field-label" htmlFor="new-method-kind">Method type</label>
          <select className="account-field-control" id="new-method-kind" name="methodKind" onChange={(event) => setMethodKind(event.currentTarget.value)} value={methodKind}>
            {METHOD_KINDS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </div>
        <div>
          <label className="account-field-label" htmlFor="new-method-name">Method name</label>
          <input autoComplete="off" className="account-field-control" id="new-method-name" maxLength={120} name="name" placeholder="For example, Wallet" required />
        </div>
        <div>
          <label className="account-field-label" htmlFor="new-method-account">Linked bank or cash account</label>
          <select className="account-field-control" disabled={creditCard} id="new-method-account" name="linkedAccountId" required={!creditCard} defaultValue="">
            {creditCard ? <option value="">No account link</option> : <option value="">Choose an active account</option>}
            {!creditCard && activeAccounts.map((account) => <option key={account.id} value={account.id}>{account.name} · {account.currencyCode}</option>)}
          </select>
        </div>
      </div>
      {creditCard
        ? <p className="text-[12px] leading-5 text-muted">Credit cards have no linked account or tracked liability in Faylo. Purchases count as expenses, but outstanding balances and statement reconciliation are not tracked.</p>
        : activeAccounts.length === 0
          ? <p className="text-[12px] leading-5 text-muted">Create an active bank or cash account before adding a funded payment method.</p>
          : <p className="text-[12px] leading-5 text-muted">The linked account determines the original transaction currency and receives or funds the account entry.</p>}
      <button className="inline-flex min-h-11 w-full items-center justify-center rounded-xl border border-border bg-raised px-4 text-[13px] font-semibold text-ink transition-colors hover:bg-raised-hover disabled:opacity-60 sm:w-auto" disabled={pending || (!creditCard && activeAccounts.length === 0)} type="submit">{pending ? "Saving method…" : "Add payment method"}</button>
    </form>
  );
}

function PaymentMethodRow({ method, accountName }: { method: TransactionPaymentMethod; accountName: string | null }) {
  const [renameState, renameAction, renamePending] = useActionState(renamePaymentMethodAction, INITIAL_METHOD_STATE);
  const [archiveState, archiveAction, archivePending] = useActionState(archivePaymentMethodAction, INITIAL_METHOD_STATE);
  return (
    <li className="rounded-2xl border border-border bg-canvas/40 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[14px] font-medium text-ink">{method.name}</p>
          <p className="mt-1 text-[12px] text-muted">{method.methodKind.replaceAll("_", " ")}{accountName ? ` · ${accountName}` : method.methodKind === "credit_card" ? " · no tracked liability" : " · no linked account"}{method.archivedAt ? " · archived" : ""}</p>
        </div>
        {method.archivedAt && <span className="rounded-full border border-border px-2.5 py-1 text-[11px] font-medium text-muted">Archived</span>}
      </div>
      {!method.archivedAt && (
        <div className="mt-4 grid gap-3 lg:grid-cols-[minmax(0,1fr)_auto]">
          <form action={renameAction} className="flex flex-col gap-2 sm:flex-row" data-draft-guard="true" data-draft-key={`rename:${method.id}`}>
            {renameState.message && <p className="account-form-message sm:basis-full" role="alert">{renameState.message}</p>}
            <input name="methodId" type="hidden" value={method.id} />
            <label className="sr-only" htmlFor={`rename-method-${method.id}`}>Rename {method.name}</label>
            <input className="account-field-control min-h-11" defaultValue={method.name} id={`rename-method-${method.id}`} maxLength={120} name="name" required />
            <button className="min-h-11 shrink-0 rounded-xl border border-border bg-raised px-4 text-[12px] font-medium text-ink hover:bg-raised-hover disabled:opacity-60" disabled={renamePending} type="submit">{renamePending ? "Saving…" : "Rename"}</button>
          </form>
          <form action={archiveAction} className="flex flex-col gap-2 sm:flex-row sm:items-center lg:justify-end" data-draft-guard="true" data-draft-key={`archive:${method.id}`}>
            {archiveState.message && <p className="account-form-message sm:basis-full" role="alert">{archiveState.message}</p>}
            <input name="methodId" type="hidden" value={method.id} />
            <label className="flex min-h-11 items-center gap-2 text-[12px] leading-5 text-muted">
              <input className="account-checkbox" name="confirmArchive" required type="checkbox" value="on" />
              Archive
            </label>
            <button className="min-h-11 shrink-0 rounded-xl border border-danger-line bg-danger-surface px-4 text-[12px] font-medium text-danger-ink hover:bg-danger-hover disabled:opacity-60" disabled={archivePending} type="submit">{archivePending ? "Archiving…" : "Archive"}</button>
          </form>
        </div>
      )}
    </li>
  );
}

export function PaymentMethodManager({
  accounts,
  paymentMethods,
}: {
  accounts: TrackedAccount[];
  paymentMethods: TransactionPaymentMethod[];
}) {
  const accountById = new Map(accounts.map((account) => [account.id, account]));

  return (
    <div className="space-y-5">
      <section aria-labelledby="method-create-title" className="rounded-3xl border border-border bg-surface p-5 sm:p-7">
        <div className="mb-5">
          <p className="text-[12px] font-medium text-muted">Transaction setup</p>
          <h3 className="mt-1 text-[19px] font-medium tracking-[-0.03em] text-ink" id="method-create-title">Add a payment method</h3>
          {accounts.length === 0 && <p className="mt-2 text-[13px] leading-5 text-muted">A bank or cash account is needed for funded methods. <Link className="text-mint underline underline-offset-4" data-confirm-discard="true" href="/accounts/new">Add an account</Link></p>}
        </div>
        <PaymentMethodCreateForm accounts={accounts} />
      </section>

      <section aria-labelledby="method-list-title" className="rounded-3xl border border-border bg-surface p-5 sm:p-7">
        <div>
          <p className="text-[12px] font-medium text-muted">Method library</p>
          <h3 className="mt-1 text-[19px] font-medium tracking-[-0.03em] text-ink" id="method-list-title">Payment methods</h3>
        </div>
        {paymentMethods.length === 0
          ? <div className="mt-5 rounded-2xl border border-dashed border-border px-5 py-8 text-center"><h4 className="mt-5 text-[14px] font-medium text-ink">No payment methods yet</h4><p className="mt-2 text-[13px] text-muted">Create a cash or debit method for tracked balance movements, or a credit card for expense-only purchases.</p></div>
          : <ul className="mt-5 space-y-3">{paymentMethods.map((method) => <PaymentMethodRow accountName={method.linkedAccountId ? accountById.get(method.linkedAccountId)?.name ?? null : null} key={method.id} method={method} />)}</ul>}
      </section>
    </div>
  );
}
