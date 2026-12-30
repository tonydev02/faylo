"use client";

import Link from "next/link";
import { useActionState, useRef, useState } from "react";
import { correctOpeningAction } from "@/app/accounts/actions";
import { accountsHref } from "@/components/accounts/accounts-list";
import { Amount } from "@/components/dashboard/amount-visibility";
import { DrawerActionRow } from "@/components/ui/drawer-action-row";
import { FieldError } from "@/components/ui/field-error";
import { drawerFormSubmit, useRefusalFocus } from "@/components/ui/refusal-focus";
import { amountInputRule } from "@/lib/accounts/currency-input";
import { formatMoney } from "@/lib/accounts/money";
import {
  openingCorrectionNote,
  openingCorrectionPreview,
  type CorrectableAccount,
  type LatestTypedValue,
  type OpeningCorrectionFormState,
  type OpeningCorrectionValues,
} from "@/lib/accounts/opening-correction";
import { formatOpeningDate } from "@/lib/accounts/presentation";

const INITIAL_STATE: OpeningCorrectionFormState = {};

// Display only: "1200000.00" shows as "1,200,000.00". The shared validator takes the commas out again.
function withThousandsSeparators(amount: string): string {
  const [whole, fraction] = amount.split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return fraction === undefined ? grouped : `${grouped}.${fraction}`;
}

// Correct opening balance (#285): amount, date and an optional reason, with one live line that says what today's balance
// becomes. An investment's value comes from its typed values, so its note says where to change that instead (#285).
// A refusal shows until one of the values changes; the result line shows only for values that could be saved.
export function OpeningCorrectionForm({ accountId, account, latestValue, today, cancelHref }: {
  accountId: string;
  account: CorrectableAccount;
  latestValue: LatestTypedValue | null;
  today: string;
  cancelHref: string;
}) {
  const [state, formAction, pending] = useActionState(correctOpeningAction, INITIAL_STATE);
  const formRef = useRef<HTMLFormElement>(null);
  useRefusalFocus(formRef, state);
  const [values, setValues] = useState<OpeningCorrectionValues>({
    openingBalance: withThousandsSeparators(account.openingBalance),
    openingAsOf: account.openingAsOf,
    reason: "",
  });
  const change = (part: Partial<OpeningCorrectionValues>) => setValues((current) => ({ ...current, ...part }));
  const refused = state.refused;
  const unchangedSinceRefusal = refused !== undefined && refused.openingBalance === values.openingBalance
    && refused.openingAsOf === values.openingAsOf && refused.reason === values.reason;
  const errors = unchangedSinceRefusal ? state.errors : undefined;
  const preview = errors ? null : openingCorrectionPreview(account, values, today);
  const rule = amountInputRule(account.currencyCode);
  const note = openingCorrectionNote(account, latestValue);

  return (
    <form className="transaction-drawer-form opening-correction-form" data-draft-guard="true" data-draft-submit="true" noValidate onSubmit={drawerFormSubmit(formAction)} ref={formRef}>
      <input name="returnScrollTop" type="hidden" value="0" />
      <input name="accountId" type="hidden" value={accountId} />
      {state.message && <p className="account-form-message" data-refusal-message role="alert" tabIndex={-1}>{state.message}</p>}
      {note === null
        ? <p className="opening-correction-intro">What the account held at the start of its opening day.</p>
        : (
          <div className="cat-notice is-warning opening-correction-warning">
            <p>
              {note.before}
              {note.amount !== null && <Amount>{note.amount}</Amount>}
              {note.after}
            </p>
            {note.link && <Link data-confirm-discard="true" href={accountsHref(accountId, "value", note.link.valuationId)} scroll={false}>{note.link.label}</Link>}
          </div>
        )}

      <div className="opening-correction-fields">
        <div>
          <label className="account-field-label" htmlFor="correct-opening-balance">Opening balance ({account.currencyCode})</label>
          <div className="account-amount-field">
            <span aria-hidden="true" className="account-amount-prefix">{rule?.prefix ?? ""}</span>
            <input
              aria-describedby={errors?.openingBalance ? "correct-opening-balance-now correct-opening-balance-error" : "correct-opening-balance-now"}
              aria-invalid={Boolean(errors?.openingBalance)}
              autoComplete="off"
              className="account-field-control account-amount-input tabular-nums"
              id="correct-opening-balance"
              inputMode={rule?.inputMode}
              name="openingBalance"
              onChange={(event) => change({ openingBalance: event.currentTarget.value })}
              type="text"
              value={values.openingBalance}
            />
          </div>
          <p className="account-field-help" id="correct-opening-balance-now">Now <Amount>{formatMoney(account.openingBalance, account.currencyCode)}</Amount></p>
        </div>
        <div>
          <label className="account-field-label" htmlFor="correct-opening-date">Opening date</label>
          <input
            aria-describedby={errors?.openingAsOf ? "correct-opening-date-now correct-opening-date-error" : "correct-opening-date-now"}
            aria-invalid={Boolean(errors?.openingAsOf)}
            className="account-field-control"
            id="correct-opening-date"
            max={today}
            name="openingAsOf"
            onChange={(event) => change({ openingAsOf: event.currentTarget.value })}
            type="date"
            value={values.openingAsOf}
          />
          <p className="account-field-help" id="correct-opening-date-now">Now {formatOpeningDate(account.openingAsOf)}</p>
        </div>
        <FieldError alert id="correct-opening-balance-error" message={errors?.openingBalance} />
        <FieldError alert id="correct-opening-date-error" message={errors?.openingAsOf} />
      </div>

      <div>
        <label className="account-field-label" htmlFor="correct-opening-reason">Reason · optional</label>
        <input
          aria-describedby={errors?.reason ? "correct-opening-reason-error" : undefined}
          aria-invalid={Boolean(errors?.reason)}
          autoComplete="off"
          className="account-field-control"
          id="correct-opening-reason"
          maxLength={500}
          name="reason"
          onChange={(event) => change({ reason: event.currentTarget.value })}
          type="text"
          value={values.reason}
        />
        <FieldError alert id="correct-opening-reason-error" message={errors?.reason} />
      </div>

      <div aria-live="polite" className="opening-correction-preview">
        {preview && (
          <>
            <p className="opening-correction-result tabular-nums">
              {preview.before}
              <strong><Amount>{preview.amount}</Amount></strong>
              {preview.difference && <>, <Amount>{preview.difference.amount}</Amount> {preview.difference.words}</>}.
            </p>
            {preview.note && <p className="opening-correction-note">{preview.note}</p>}
          </>
        )}
      </div>

      <DrawerActionRow>
        <Link className="cat-secondary-button" data-confirm-discard="true" href={cancelHref} scroll={false}>Cancel</Link>
        <button className="cat-primary-button" disabled={pending} type="submit">{pending ? "Saving correction…" : "Save correction"}</button>
      </DrawerActionRow>
    </form>
  );
}
