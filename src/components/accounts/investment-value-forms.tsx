"use client";

import Link from "next/link";
import { type RefObject, useActionState, useLayoutEffect, useRef, useState } from "react";
import {
  deleteInvestmentValueAction,
  saveInvestedSoFarAction,
  saveInvestmentValueAction,
  updateInvestmentValueAction,
} from "@/app/accounts/actions";
import { Amount } from "@/components/dashboard/amount-visibility";
import { formatMoney } from "@/lib/accounts/money";
import { formatOpeningDate } from "@/lib/accounts/presentation";
import type { InvestmentValueFormState } from "@/lib/investments/validation";

const INITIAL_STATE: InvestmentValueFormState = {};
const SUBMIT_CLASS = "inline-flex min-h-12 items-center justify-center rounded-2xl bg-mint px-5 text-[14px] font-semibold text-canvas transition-colors hover:bg-mint-hover disabled:cursor-wait disabled:opacity-60";
const DANGER_CLASS = "inline-flex min-h-12 items-center justify-center rounded-2xl border border-danger-line bg-danger-surface px-4 text-[14px] font-medium text-danger-ink transition-colors hover:bg-danger-hover disabled:cursor-wait disabled:opacity-60";
const ICON_BUTTON_CLASS = "inline-flex min-h-11 min-w-11 items-center justify-center rounded-xl border border-border bg-raised px-3 text-[13px] font-medium text-ink transition-colors hover:bg-raised-hover";
const BARE_ICON_BUTTON_CLASS = "inline-flex h-11 w-11 items-center justify-center rounded-[10px] border border-transparent bg-transparent text-muted transition-colors hover:text-ink";

function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null;
  return <p className="account-field-error" id={id}>{message}</p>;
}

// React clears uncontrolled fields once a form action completes, so a rejected save would wipe what the owner typed.
// The submitted entries are put back when the action returns an error. A saved form is replaced by the redirect instead.
function useKeepEntriesOnError(
  formRef: RefObject<HTMLFormElement | null>,
  submitted: FormData | null,
  state: InvestmentValueFormState,
) {
  useLayoutEffect(() => {
    const form = formRef.current;
    if (!form || !submitted || (!state.message && !state.errors)) return;
    for (const [name, value] of submitted.entries()) {
      const field = form.elements.namedItem(name);
      if (field instanceof HTMLInputElement && field.type !== "hidden" && typeof value === "string") field.value = value;
    }
  }, [formRef, submitted, state]);
}

// The currency's symbol for the value field's prefix (¥ for JPY, $ for USD), or the code when the locale has none.
function currencySymbol(currencyCode: string): string {
  return new Intl.NumberFormat("en-US", { currency: currencyCode, style: "currency" })
    .formatToParts(0).find((part) => part.type === "currency")?.value ?? currencyCode;
}

// Display only: "1200000.00" shows as "1,200,000.00". Saving strips the commas (normalizeAmountInput), so the stored value is unchanged.
function withThousandsSeparators(amount: string): string {
  const [whole, fraction] = amount.split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return fraction === undefined ? grouped : `${grouped}.${fraction}`;
}

// Update value (date, value) for an account that already has a value, or the first value with optional invested so far.
export function InvestmentValueForm({
  accountId,
  currencyCode,
  defaultDate,
  currentValue,
  firstValue,
  onCancel,
}: {
  accountId: string;
  currencyCode: string;
  defaultDate: string;
  // The account's current value, prefilled into Value in <currency> for an update (the owner can change it).
  currentValue?: string | null;
  firstValue: boolean;
  // Update value (#136) can be closed without saving; the first value form stays open.
  onCancel?: () => void;
}) {
  const [state, formAction, pending] = useActionState(saveInvestmentValueAction, INITIAL_STATE);
  const formRef = useRef<HTMLFormElement>(null);
  const [submitted, setSubmitted] = useState<FormData | null>(null);
  useKeepEntriesOnError(formRef, submitted, state);
  const prefix = firstValue ? "first" : "update";
  const errors = state.errors;

  return (
    <form
      action={(formData) => {
        setSubmitted(formData);
        formAction(formData);
      }}
      className="account-value-form"
      data-draft-guard="true"
      data-draft-submit="true"
      ref={formRef}
    >
      <input name="returnScrollTop" type="hidden" value="0" />
      <input name="accountId" type="hidden" value={accountId} />
      {state.message && <p className="account-form-message" role="alert">{state.message}</p>}

      <div className="account-value-fields">
        <div>
          <label className="account-field-label" htmlFor={`${prefix}-value-date-${accountId}`}>Date</label>
          <input
            aria-describedby={errors?.valuedOn ? `${prefix}-value-date-error` : undefined}
            aria-invalid={Boolean(errors?.valuedOn)}
            className="account-field-control"
            defaultValue={defaultDate}
            id={`${prefix}-value-date-${accountId}`}
            name="valuedOn"
            required
            type="date"
          />
          <FieldError id={`${prefix}-value-date-error`} message={errors?.valuedOn} />
        </div>
        <div>
          <label className="account-field-label" htmlFor={`${prefix}-value-amount-${accountId}`}>Value in {currencyCode}</label>
          <div className="account-yen-field">
            <span aria-hidden="true">{currencySymbol(currencyCode)}</span>
            <input
              aria-describedby={errors?.value ? `${prefix}-value-amount-error` : undefined}
              aria-invalid={Boolean(errors?.value)}
              autoComplete="off"
              className="account-field-control"
              defaultValue={currentValue ? withThousandsSeparators(currentValue) : undefined}
              id={`${prefix}-value-amount-${accountId}`}
              inputMode="decimal"
              name="value"
              required
              type="text"
            />
          </div>
          <FieldError id={`${prefix}-value-amount-error`} message={errors?.value} />
        </div>
      </div>

      {firstValue && (
        <div>
          <label className="account-field-label" htmlFor={`first-invested-${accountId}`}>Invested so far ({currencyCode})</label>
          <input
            aria-describedby={errors?.investedSoFar ? "first-invested-error" : "first-invested-help"}
            aria-invalid={Boolean(errors?.investedSoFar)}
            autoComplete="off"
            className="account-field-control"
            id={`first-invested-${accountId}`}
            inputMode="decimal"
            name="investedSoFar"
            type="text"
          />
          <p className="account-field-help" id="first-invested-help">Optional. Needed to show gain.</p>
          <FieldError id="first-invested-error" message={errors?.investedSoFar} />
        </div>
      )}

      <div className="account-form-actions">
        {onCancel && <button className="account-btn-secondary" onClick={onCancel} type="button">Cancel</button>}
        <button className="account-btn-primary" disabled={pending} type="submit">
          {pending ? "Saving value…" : firstValue ? "Save first value" : "Save"}
        </button>
      </div>
    </form>
  );
}

// One valuation row in the history: a value, with Edit (date and value) and Delete (confirmed).
export function ValuationHistoryRow({
  accountId,
  valuationId,
  valuedOn,
  valueAmount,
  currencyCode,
  archived,
}: {
  accountId: string;
  valuationId: string;
  valuedOn: string;
  valueAmount: string;
  currencyCode: string;
  archived: boolean;
}) {
  const [mode, setMode] = useState<"view" | "edit" | "delete">("view");
  const [editState, editAction, editPending] = useActionState(updateInvestmentValueAction, INITIAL_STATE);
  const editFormRef = useRef<HTMLFormElement>(null);
  const [editSubmitted, setEditSubmitted] = useState<FormData | null>(null);
  useKeepEntriesOnError(editFormRef, editSubmitted, editState);
  const [deleteState, deleteAction, deletePending] = useActionState(deleteInvestmentValueAction, INITIAL_STATE);
  const dateLabel = formatOpeningDate(valuedOn);
  const amountLabel = formatMoney(valueAmount, currencyCode);

  if (mode === "edit") {
    return (
      <li className="investment-history-edit">
        <form
          action={(formData) => {
            setEditSubmitted(formData);
            editAction(formData);
          }}
          className="space-y-4"
          data-draft-guard="true"
          data-draft-submit="true"
          ref={editFormRef}
        >
          <input name="returnScrollTop" type="hidden" value="0" />
          <input name="accountId" type="hidden" value={accountId} />
          <input name="valuationId" type="hidden" value={valuationId} />
          {editState.message && <p className="account-form-message" role="alert">{editState.message}</p>}
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="account-field-label" htmlFor={`edit-date-${valuationId}`}>Date</label>
              <input
                aria-describedby={editState.errors?.valuedOn ? `edit-date-error-${valuationId}` : undefined}
                aria-invalid={Boolean(editState.errors?.valuedOn)}
                className="account-field-control"
                defaultValue={valuedOn}
                id={`edit-date-${valuationId}`}
                name="valuedOn"
                required
                type="date"
              />
              <FieldError id={`edit-date-error-${valuationId}`} message={editState.errors?.valuedOn} />
            </div>
            <div>
              <label className="account-field-label" htmlFor={`edit-value-${valuationId}`}>Value in {currencyCode}</label>
              <input
                aria-describedby={editState.errors?.value ? `edit-value-error-${valuationId}` : undefined}
                aria-invalid={Boolean(editState.errors?.value)}
                autoComplete="off"
                className="account-field-control"
                defaultValue={valueAmount}
                id={`edit-value-${valuationId}`}
                inputMode="decimal"
                name="value"
                required
                type="text"
              />
              <FieldError id={`edit-value-error-${valuationId}`} message={editState.errors?.value} />
            </div>
          </div>
          <div className="flex flex-wrap gap-3">
            <button className={SUBMIT_CLASS} disabled={editPending} type="submit">{editPending ? "Saving value…" : "Save value"}</button>
            <button className={ICON_BUTTON_CLASS} onClick={() => setMode("view")} type="button">Cancel</button>
          </div>
        </form>
      </li>
    );
  }

  if (mode === "delete") {
    return (
      <li className="investment-history-edit">
        <form action={deleteAction} className="space-y-4" data-draft-guard="true" data-draft-submit="true">
          <input name="returnScrollTop" type="hidden" value="0" />
          <input name="accountId" type="hidden" value={accountId} />
          <input name="valuationId" type="hidden" value={valuationId} />
          {deleteState.message && <p className="account-form-message" role="alert">{deleteState.message}</p>}
          <label className="flex min-h-11 cursor-pointer items-start gap-3 text-[13px] leading-6 text-muted">
            <input className="account-checkbox mt-1" name="confirmDelete" required type="checkbox" value="on" />
            <span>Delete the value of {dateLabel} (<Amount>{amountLabel}</Amount>). The balance will be recalculated from the remaining values.</span>
          </label>
          <div className="flex flex-wrap gap-3">
            <button className={DANGER_CLASS} disabled={deletePending} type="submit">{deletePending ? "Deleting value…" : "Delete value"}</button>
            <button className={ICON_BUTTON_CLASS} onClick={() => setMode("view")} type="button">Cancel</button>
          </div>
        </form>
      </li>
    );
  }

  return (
    <li>
      <div className="account-movement-main">
        <strong>Value</strong>
        <span>{dateLabel}</span>
      </div>
      <div className="account-movement-value">
        <strong><Amount>{amountLabel}</Amount></strong>
        {!archived && (
          <span className="investment-history-actions">
            <button aria-label={`Edit value of ${dateLabel}`} className={BARE_ICON_BUTTON_CLASS} onClick={() => setMode("edit")} title="Edit" type="button">
              <svg aria-hidden="true" fill="none" focusable="false" height="18" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" viewBox="0 0 24 24" width="18"><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" /></svg>
            </button>
            <button aria-label={`Delete value of ${dateLabel}`} className={BARE_ICON_BUTTON_CLASS} onClick={() => setMode("delete")} title="Delete" type="button">
              <svg aria-hidden="true" fill="none" focusable="false" height="18" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" viewBox="0 0 24 24" width="18"><path d="M3 6h18" /><path d="M8 6V4h8v2" /><path d="M6 6l1 14h10l1-14" /></svg>
            </button>
          </span>
        )}
      </div>
    </li>
  );
}

// Invested so far and its date (#109): the cost base for the gain. Set after the first valuation, and corrected later.
export function InvestedSoFarForm({
  accountId,
  currencyCode,
  defaultDate,
  investedSoFar,
  investedSoFarOn,
}: {
  accountId: string;
  currencyCode: string;
  defaultDate: string;
  investedSoFar: string | null;
  investedSoFarOn: string | null;
}) {
  const [state, formAction, pending] = useActionState(saveInvestedSoFarAction, INITIAL_STATE);
  const formRef = useRef<HTMLFormElement>(null);
  const [submitted, setSubmitted] = useState<FormData | null>(null);
  useKeepEntriesOnError(formRef, submitted, state);
  const errors = state.errors;

  return (
    <form
      action={(formData) => {
        setSubmitted(formData);
        formAction(formData);
      }}
      className="space-y-5"
      data-draft-guard="true"
      data-draft-submit="true"
      ref={formRef}
    >
      <input name="returnScrollTop" type="hidden" value="0" />
      <input name="accountId" type="hidden" value={accountId} />
      {state.message && <p className="account-form-message" role="alert">{state.message}</p>}

      <div className="grid gap-5 sm:grid-cols-2">
        <div>
          <label className="account-field-label" htmlFor={`invested-amount-${accountId}`}>Invested so far ({currencyCode})</label>
          <input
            aria-describedby={errors?.investedSoFar ? `invested-amount-error-${accountId}` : `invested-amount-help-${accountId}`}
            aria-invalid={Boolean(errors?.investedSoFar)}
            autoComplete="off"
            className="account-field-control"
            defaultValue={investedSoFar ?? ""}
            id={`invested-amount-${accountId}`}
            inputMode="decimal"
            name="investedSoFar"
            required
            type="text"
          />
          <p className="account-field-help" id={`invested-amount-help-${accountId}`}>Transfers in and out after this date change the cost.</p>
          <FieldError id={`invested-amount-error-${accountId}`} message={errors?.investedSoFar} />
        </div>
        <div>
          <label className="account-field-label" htmlFor={`invested-date-${accountId}`}>Invested on</label>
          <input
            aria-describedby={errors?.investedSoFarOn ? `invested-date-error-${accountId}` : undefined}
            aria-invalid={Boolean(errors?.investedSoFarOn)}
            className="account-field-control"
            defaultValue={investedSoFarOn ?? defaultDate}
            id={`invested-date-${accountId}`}
            name="investedSoFarOn"
            required
            type="date"
          />
          <FieldError id={`invested-date-error-${accountId}`} message={errors?.investedSoFarOn} />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <button className={SUBMIT_CLASS} disabled={pending} type="submit">
          {pending ? "Saving…" : "Save invested so far"}
        </button>
        <Link className={ICON_BUTTON_CLASS} data-confirm-discard="true" href={`/accounts?selected=${accountId}`} scroll={false}>Cancel</Link>
      </div>
    </form>
  );
}
