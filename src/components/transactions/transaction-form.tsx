"use client";

import Link from "next/link";
import { useRef, useState, useActionState, type ReactNode } from "react";
import type { CurrencyOption } from "@/lib/accounts/money";
import type { TransactionCategory, TransactionPaymentMethod } from "@/lib/transactions/repository";
import { categoryPath } from "@/lib/transactions/presentation";
import type { TransactionFormState, TransactionKind } from "@/lib/transactions/validation";
import { drawerFormSubmit, useRefusalFocus } from "@/components/ui/refusal-focus";
import { CategoryPicker } from "@/components/transactions/category-picker";
import { buildPickerGroups, initialPickerValue } from "@/lib/transactions/category-picker";
import { DrawerActionRow } from "@/components/ui/drawer-action-row";
import { FieldError } from "@/components/ui/field-error";
import { AccountChooser } from "@/components/transactions/account-chooser";
import type { AccountDisplays } from "@/lib/accounts/chooser-displays";
import { methodOptions } from "@/lib/transactions/account-chooser";

type TransactionAction = (previous: TransactionFormState, formData: FormData) => Promise<TransactionFormState>;
type MethodOption = TransactionPaymentMethod & { accountName: string | null; accountCurrency: string | null; accountKind: "bank" | "cash" | "investment" | "gold" | null };
type InitialValues = {
  transactionKind: TransactionKind;
  amount: string;
  currencyCode: string;
  occurredOn: string;
  categoryId: string;
  paymentMethodId: string;
  merchant: string;
  note: string;
};

// Expense and income, and the correction of a manual one. Every value is controlled, so a refused save keeps what the
// owner typed, the date included (P-001). The fields keep their names and validation; the server action is unchanged.
export function TransactionForm({
  action,
  categories,
  categoriesSetUp,
  paymentMethods,
  accountDisplays,
  currencies,
  defaultDate,
  idempotencyKey,
  initialValues,
  transactionId,
  correcting = false,
  cancelHref = "/transactions",
  returnTo = "/transactions",
  setupLinks,
}: {
  action: TransactionAction;
  categories: TransactionCategory[];
  // Whether the one-time category setup has run (#198). The picker needs it; before it the native select stays.
  categoriesSetUp: boolean;
  paymentMethods: MethodOption[];
  // The tile and the current balance of each active account (#234).
  accountDisplays: AccountDisplays;
  currencies: readonly CurrencyOption[];
  defaultDate: string;
  idempotencyKey: string;
  initialValues?: Partial<InitialValues>;
  transactionId?: string;
  correcting?: boolean;
  cancelHref?: string;
  returnTo?: string;
  // The Manage categories and Manage payment methods links, shown above the action row (#133).
  setupLinks?: ReactNode;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  const formRef = useRef<HTMLFormElement>(null);
  useRefusalFocus(formRef, state);
  const submit = drawerFormSubmit(formAction);
  const transactionKind: TransactionKind = initialValues?.transactionKind ?? "expense";
  const [amount, setAmount] = useState(initialValues?.amount ?? "");
  const [occurredOn, setOccurredOn] = useState(initialValues?.occurredOn ?? defaultDate);
  // #201, #227: after the setup only subcategories can be chosen, in the picker. Before it the native select stays.
  const savedCategoryId = initialValues?.categoryId ?? "";
  const pickerGroups = categoriesSetUp ? buildPickerGroups(categories, transactionKind, savedCategoryId) : [];
  const usesPicker = pickerGroups.length > 0;
  const initialCategory = categoriesSetUp ? initialPickerValue(categories, pickerGroups, savedCategoryId) : { categoryId: savedCategoryId, hint: null };
  const [categoryId, setCategoryId] = useState(initialCategory.categoryId);
  const [paymentMethodId, setPaymentMethodId] = useState(initialValues?.paymentMethodId ?? "");
  const [currencyCode, setCurrencyCode] = useState(initialValues?.currencyCode ?? "JPY");
  const [merchant, setMerchant] = useState(initialValues?.merchant ?? "");
  const [note, setNote] = useState(initialValues?.note ?? "");
  const [correctionReason, setCorrectionReason] = useState("");
  // The native select's options. After the setup it is shown only when no subcategory exists, and then it offers nothing.
  const availableCategories = categoriesSetUp ? [] : categories.filter((category) => category.kind === transactionKind && category.archivedAt === null);
  const nothingToChoose = !usesPicker && availableCategories.length === 0;
  const availableMethods = paymentMethods.filter((method) => method.archivedAt === null && (transactionKind !== "income" || method.methodKind !== "credit_card") && (transactionKind !== "expense" || (method.accountKind !== "investment" && method.accountKind !== "gold")));
  const selectedMethod = availableMethods.find((method) => method.id === paymentMethodId);
  const categoryError = state.errors?.categoryId;
  const paymentMethodError = state.errors?.paymentMethodId;
  const amountError = state.errors?.amount;
  const dateError = state.errors?.occurredOn;
  const currencyError = state.errors?.currencyCode;
  const merchantError = state.errors?.merchant;
  const noteError = state.errors?.note;

  function chooseMethod(methodId: string) {
    setPaymentMethodId(methodId);
    const method = paymentMethods.find((candidate) => candidate.id === methodId);
    if (method?.accountCurrency) setCurrencyCode(method.accountCurrency);
  }

  // The Transaction date field, shared by both layouts of the Category row (#201).
  const dateField = (
    <div>
      <label className="account-field-label" htmlFor="transaction-date">Transaction date</label>
      <input
        aria-describedby={dateError ? "transaction-date-error" : undefined}
        aria-invalid={Boolean(dateError)}
        className="account-field-control"
        id="transaction-date"
        name="occurredOn"
        onChange={(event) => setOccurredOn(event.currentTarget.value)}
        required
        type="date"
        value={occurredOn}
      />
      <FieldError id="transaction-date-error" message={dateError} />
    </div>
  );

  return (
    <form className="transaction-drawer-form" data-draft-guard="true" data-draft-submit="true" onSubmit={submit} ref={formRef}>
      {state.message && <p className="account-form-message" data-refusal-message role="alert" tabIndex={-1}>{state.message}</p>}
      <input name="returnTo" type="hidden" value={returnTo} />
      <input name="returnScrollTop" type="hidden" value="0" />
      <input name="idempotencyKey" type="hidden" value={idempotencyKey} />
      {transactionId && <input name="transactionId" type="hidden" value={transactionId} />}
      <input name="transactionKind" type="hidden" value={transactionKind} />

      <div className="transaction-drawer-grid">
        <div className="transaction-amount-row">
          <div>
            <label className="account-field-label" htmlFor="transaction-amount">Amount</label>
            <input
              aria-describedby={amountError ? "transaction-amount-error" : undefined}
              aria-invalid={Boolean(amountError)}
              autoComplete="off"
              className="account-field-control transaction-amount-input"
              id="transaction-amount"
              inputMode="decimal"
              name="amount"
              onChange={(event) => setAmount(event.currentTarget.value)}
              placeholder="0"
              required
              type="text"
              value={amount}
            />
            <FieldError id="transaction-amount-error" message={amountError} />
          </div>
          <div>
            <label className="account-field-label" htmlFor="transaction-currency">Currency</label>
            <select
              aria-describedby={currencyError ? "transaction-currency-error" : undefined}
              aria-invalid={Boolean(currencyError)}
              className="account-field-control"
              id="transaction-currency"
              name="currencyCode"
              onChange={(event) => setCurrencyCode(event.currentTarget.value)}
              required
              value={currencyCode}
            >
              {currencies.filter(({ code }) => !selectedMethod?.accountCurrency || code === selectedMethod.accountCurrency).map(({ code }) => (
                <option key={code} value={code}>{code}</option>
              ))}
            </select>
            <FieldError id="transaction-currency-error" message={currencyError} />
          </div>
        </div>
        <p className="transaction-drawer-help">JPY and VND use whole units; USD uses 2 decimals.</p>

        {usesPicker ? (
          <>
            <div className="transaction-drawer-full">
              <CategoryPicker error={categoryError} groups={pickerGroups} hint={categoryId === "" ? initialCategory.hint : null} onChange={setCategoryId} value={categoryId} />
            </div>
            <div className="transaction-drawer-full">{dateField}</div>
          </>
        ) : (
          <div className="transaction-date-category">
            {dateField}
            <div>
              <label className="account-field-label" htmlFor="transaction-category">Category</label>
              <select
                aria-describedby={categoryError ? "transaction-category-error" : undefined}
                aria-invalid={Boolean(categoryError)}
                className="account-field-control"
                id="transaction-category"
                name="categoryId"
                onChange={(event) => setCategoryId(event.currentTarget.value)}
                required
                value={categoryId}
              >
                <option value="">Choose category</option>
                {availableCategories.map((category) => {
                  const parent = categories.find((candidate) => candidate.id === category.parentId);
                  return <option key={category.id} value={category.id}>{categoryPath(category.name, parent?.name ?? null)}</option>;
                })}
              </select>
              <FieldError id="transaction-category-error" message={categoryError} />
              {nothingToChoose && (
                <p className="account-field-help">
                  {categoriesSetUp ? `Add an ${transactionKind} subcategory in Categories before saving.` : `Create an ${transactionKind} category before saving.`}
                </p>
              )}
            </div>
          </div>
        )}

        <div className="transaction-drawer-full">
          <AccountChooser
            error={paymentMethodError}
            id="transaction-payment-method"
            label="Payment method and account"
            name="paymentMethodId"
            onChange={chooseMethod}
            options={methodOptions(availableMethods, accountDisplays)}
            placeholder=""
            value={paymentMethodId}
          />
          <p className="account-field-help">
            {selectedMethod?.methodKind === "credit_card"
              ? "Credit-card purchases count as spending without changing a bank balance. Faylo does not track outstanding card balances or reconcile statements; Estimated net worth can overstate true net worth."
              : selectedMethod?.accountName
                ? `This transaction will use ${selectedMethod.accountName} in ${selectedMethod.accountCurrency}.`
                : "Unassigned activity is reportable but does not change an account balance. Add a payment method to track funded activity."}
          </p>
        </div>

        <div className="transaction-drawer-full">
          <label className="account-field-label" htmlFor="transaction-merchant">Merchant or source <span className="font-normal text-muted">· optional</span></label>
          <input aria-describedby={merchantError ? "transaction-merchant-error" : undefined} aria-invalid={Boolean(merchantError)} autoComplete="organization" className="account-field-control" id="transaction-merchant" maxLength={200} name="merchant" onChange={(event) => setMerchant(event.currentTarget.value)} placeholder="Where it happened" type="text" value={merchant} />
          <FieldError id="transaction-merchant-error" message={merchantError} />
        </div>

        <div className="transaction-drawer-full">
          <label className="account-field-label" htmlFor="transaction-note">Note <span className="font-normal text-muted">· optional</span></label>
          <textarea aria-describedby={noteError ? "transaction-note-error" : undefined} aria-invalid={Boolean(noteError)} className="account-field-control transaction-note-input" id="transaction-note" maxLength={4000} name="note" onChange={(event) => setNote(event.currentTarget.value)} placeholder="Add a detail for your records" value={note} />
          <FieldError id="transaction-note-error" message={noteError} />
        </div>

        {correcting && (
          <div className="transaction-drawer-full">
            <label className="account-field-label" htmlFor="correction-reason">Why is this being corrected?</label>
            <input className="account-field-control" id="correction-reason" maxLength={500} name="correctionReason" onChange={(event) => setCorrectionReason(event.currentTarget.value)} placeholder="For example, entered the wrong amount" required value={correctionReason} />
          </div>
        )}
      </div>

      {correcting && <p className="transaction-drawer-note">Saving creates an atomic correction: the original will remain in history as voided, and the replacement becomes the active transaction. If the replacement fails validation, the original stays posted.</p>}
      {setupLinks}
      <DrawerActionRow>
        <Link className="cat-secondary-button" data-confirm-discard="true" href={cancelHref} scroll={false}>Cancel</Link>
        <button className="cat-primary-button" disabled={pending || nothingToChoose} type="submit">
          {pending ? "Saving transaction…" : correcting ? "Save correction" : "Save transaction"}
        </button>
      </DrawerActionRow>
    </form>
  );
}
