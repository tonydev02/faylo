"use client";

import { useActionState, useState } from "react";
import {
  deleteInvestmentValueAction,
  saveInvestmentValueAction,
  updateInvestmentValueAction,
} from "@/app/accounts/actions";
import { formatMoney } from "@/lib/accounts/money";
import { formatOpeningDate } from "@/lib/accounts/presentation";
import type { InvestmentValueFormState } from "@/lib/investments/validation";

const INITIAL_STATE: InvestmentValueFormState = {};
const SUBMIT_CLASS = "inline-flex min-h-12 items-center justify-center rounded-2xl bg-mint px-5 text-[14px] font-semibold text-canvas transition-colors hover:bg-mint-hover disabled:cursor-wait disabled:opacity-60";
const DANGER_CLASS = "inline-flex min-h-12 items-center justify-center rounded-2xl border border-danger-line bg-danger-surface px-4 text-[14px] font-medium text-danger-ink transition-colors hover:bg-danger-hover disabled:cursor-wait disabled:opacity-60";
const ICON_BUTTON_CLASS = "inline-flex min-h-11 min-w-11 items-center justify-center rounded-xl border border-border bg-raised px-3 text-[13px] font-medium text-ink transition-colors hover:bg-raised-hover";

function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null;
  return <p className="account-field-error" id={id}>{message}</p>;
}

// Update value (date, value) for an account that already has a value, or the first value with optional invested so far.
export function InvestmentValueForm({
  accountId,
  currencyCode,
  defaultDate,
  firstValue,
}: {
  accountId: string;
  currencyCode: string;
  defaultDate: string;
  firstValue: boolean;
}) {
  const [state, formAction, pending] = useActionState(saveInvestmentValueAction, INITIAL_STATE);
  const prefix = firstValue ? "first" : "update";
  const errors = state.errors;

  return (
    <form action={formAction} className="space-y-5" data-draft-guard="true" data-draft-submit="true">
      <input name="returnScrollTop" type="hidden" value="0" />
      <input name="accountId" type="hidden" value={accountId} />
      {state.message && <p className="account-form-message" role="alert">{state.message}</p>}

      <div className="grid gap-5 sm:grid-cols-2">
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
          <input
            aria-describedby={errors?.value ? `${prefix}-value-amount-error` : undefined}
            aria-invalid={Boolean(errors?.value)}
            autoComplete="off"
            className="account-field-control"
            id={`${prefix}-value-amount-${accountId}`}
            inputMode="numeric"
            name="value"
            required
            type="text"
          />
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
            inputMode="numeric"
            name="investedSoFar"
            type="text"
          />
          <p className="account-field-help" id="first-invested-help">Optional. Needed to show gain.</p>
          <FieldError id="first-invested-error" message={errors?.investedSoFar} />
        </div>
      )}

      <button className={SUBMIT_CLASS} disabled={pending} type="submit">
        {pending ? "Saving value…" : firstValue ? "Save first value" : "Save"}
      </button>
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
  const [deleteState, deleteAction, deletePending] = useActionState(deleteInvestmentValueAction, INITIAL_STATE);
  const dateLabel = formatOpeningDate(valuedOn);
  const amountLabel = formatMoney(valueAmount, currencyCode);

  if (mode === "edit") {
    return (
      <li className="investment-history-edit">
        <form action={editAction} className="space-y-4" data-draft-guard="true" data-draft-submit="true">
          <input name="returnScrollTop" type="hidden" value="0" />
          <input name="accountId" type="hidden" value={accountId} />
          <input name="valuationId" type="hidden" value={valuationId} />
          {editState.message && <p className="account-form-message" role="alert">{editState.message}</p>}
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="account-field-label" htmlFor={`edit-date-${valuationId}`}>Date</label>
              <input className="account-field-control" defaultValue={valuedOn} id={`edit-date-${valuationId}`} name="valuedOn" required type="date" />
            </div>
            <div>
              <label className="account-field-label" htmlFor={`edit-value-${valuationId}`}>Value in {currencyCode}</label>
              <input className="account-field-control" defaultValue={valueAmount} id={`edit-value-${valuationId}`} inputMode="numeric" name="value" required type="text" />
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
            <span>Delete the value of {dateLabel} ({amountLabel}). The balance will be recalculated from the remaining values.</span>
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
        <strong>{dateLabel}</strong>
        <span>Value</span>
      </div>
      <div className="account-movement-value">
        <strong>{amountLabel}</strong>
        {!archived && (
          <span className="investment-history-actions">
            <button aria-label={`Edit value of ${dateLabel}`} className={ICON_BUTTON_CLASS} onClick={() => setMode("edit")} type="button">Edit</button>
            <button aria-label={`Delete value of ${dateLabel}`} className={ICON_BUTTON_CLASS} onClick={() => setMode("delete")} type="button">Delete</button>
          </span>
        )}
      </div>
    </li>
  );
}
