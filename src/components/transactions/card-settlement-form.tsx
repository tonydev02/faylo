"use client";

import { useActionState, useRef, useState } from "react";
import Link from "next/link";
import type { TrackedAccount } from "@/lib/accounts/repository";
import type { TransactionPaymentMethod } from "@/lib/transactions/repository";
import type { CardSettlementFormState } from "@/lib/transactions/validation";
import { drawerFormSubmit, useRefusalFocus } from "@/components/ui/refusal-focus";
import { DrawerActionRow } from "@/components/ui/drawer-action-row";

type CardSettlementAction = (previous: CardSettlementFormState, formData: FormData) => Promise<CardSettlementFormState>;

function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null;
  return <p className="account-field-error" id={id}>{message}</p>;
}

// Card payment (#133). Its values are controlled, so a refused save keeps them (P-001); the action and its validation are unchanged.
export function CardSettlementForm({
  action,
  accounts,
  creditCards,
  defaultDate,
  idempotencyKey,
  cancelHref = "/transactions",
  returnTo = "/transactions",
}: {
  action: CardSettlementAction;
  accounts: TrackedAccount[];
  creditCards: TransactionPaymentMethod[];
  defaultDate: string;
  idempotencyKey: string;
  cancelHref?: string;
  returnTo?: string;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  const formRef = useRef<HTMLFormElement>(null);
  useRefusalFocus(formRef, state);
  const submit = drawerFormSubmit(formAction);
  const [accountId, setAccountId] = useState(accounts[0]?.id ?? "");
  const [paymentMethodId, setPaymentMethodId] = useState(creditCards[0]?.id ?? "");
  const [amount, setAmount] = useState("");
  const [occurredOn, setOccurredOn] = useState(defaultDate);
  const [note, setNote] = useState("");
  const selectedAccount = accounts.find((account) => account.id === accountId);
  const errors = state.errors;

  return (
    <form className="transaction-drawer-form" data-draft-guard="true" data-draft-submit="true" onSubmit={submit} ref={formRef}>
      {state.message && <p className="account-form-message" data-refusal-message role="alert" tabIndex={-1}>{state.message}</p>}
      <input name="returnTo" type="hidden" value={returnTo} />
      <input name="returnScrollTop" type="hidden" value="0" />
      <input name="idempotencyKey" type="hidden" value={idempotencyKey} />
      <input name="currencyCode" type="hidden" value={selectedAccount?.currencyCode ?? ""} />

      <div className="transaction-drawer-full">
        <label className="account-field-label" htmlFor="settlement-card">Credit card</label>
        <select
          aria-describedby={errors?.paymentMethodId ? "settlement-card-error" : undefined}
          aria-invalid={Boolean(errors?.paymentMethodId)}
          className="account-field-control"
          id="settlement-card"
          name="paymentMethodId"
          onChange={(event) => setPaymentMethodId(event.currentTarget.value)}
          required
          value={paymentMethodId}
        >
          <option value="">Choose a credit card</option>
          {creditCards.map((card) => <option key={card.id} value={card.id}>{card.name}</option>)}
        </select>
        <FieldError id="settlement-card-error" message={errors?.paymentMethodId} />
      </div>

      <div className="transaction-drawer-full">
        <label className="account-field-label" htmlFor="settlement-account">Pay from funded account</label>
        <select
          aria-describedby={errors?.accountId ? "settlement-account-error" : errors?.currencyCode ? "settlement-currency-error" : undefined}
          aria-invalid={Boolean(errors?.accountId || errors?.currencyCode)}
          className="account-field-control"
          id="settlement-account"
          name="accountId"
          onChange={(event) => setAccountId(event.currentTarget.value)}
          required
          value={accountId}
        >
          <option value="">Choose a bank or cash account</option>
          {accounts.map((account) => <option key={account.id} value={account.id}>{account.name} · {account.accountKind} · {account.currencyCode}</option>)}
        </select>
        <FieldError id="settlement-account-error" message={errors?.accountId} />
        <p className="account-field-help">This account is debited once. Settlement currency follows its currency: {selectedAccount?.currencyCode ?? "choose an account"}.</p>
        <FieldError id="settlement-currency-error" message={errors?.currencyCode} />
      </div>

      <div className="transaction-amount-row">
        <div>
          <label className="account-field-label" htmlFor="settlement-amount">Settlement amount</label>
          <input
            aria-describedby={errors?.amount ? "settlement-amount-error" : undefined}
            aria-invalid={Boolean(errors?.amount)}
            autoComplete="off"
            className="account-field-control transaction-amount-input"
            id="settlement-amount"
            inputMode="decimal"
            name="amount"
            onChange={(event) => setAmount(event.currentTarget.value)}
            placeholder="0"
            required
            type="text"
            value={amount}
          />
          <FieldError id="settlement-amount-error" message={errors?.amount} />
        </div>
        <div>
          <label className="account-field-label" htmlFor="settlement-date">Payment date</label>
          <input
            aria-describedby={errors?.occurredOn ? "settlement-date-error" : undefined}
            aria-invalid={Boolean(errors?.occurredOn)}
            className="account-field-control"
            id="settlement-date"
            name="occurredOn"
            onChange={(event) => setOccurredOn(event.currentTarget.value)}
            required
            type="date"
            value={occurredOn}
          />
          <FieldError id="settlement-date-error" message={errors?.occurredOn} />
        </div>
      </div>

      <div className="transaction-drawer-full">
        <label className="account-field-label" htmlFor="settlement-note">Note <span className="font-normal text-muted">· optional</span></label>
        <textarea className="account-field-control transaction-note-input" id="settlement-note" maxLength={4000} name="note" onChange={(event) => setNote(event.currentTarget.value)} placeholder="For example, October card payment" value={note} />
        <FieldError id="settlement-note-error" message={errors?.note} />
      </div>

      <DrawerActionRow>
        <Link className="cat-secondary-button" data-confirm-discard="true" href={cancelHref} scroll={false}>Cancel</Link>
        <button className="cat-primary-button" disabled={pending} type="submit">
          {pending ? "Recording settlement…" : "Record card settlement"}
        </button>
      </DrawerActionRow>
    </form>
  );
}
