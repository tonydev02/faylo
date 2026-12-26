"use client";

import { useEffect, useRef, useState } from "react";
import { useActionState } from "react";
import { useFormStatus } from "react-dom";
import { formatMoney } from "@/lib/accounts/money";
import { multiplyDecimalAndRoundToInteger, isPositiveDecimal } from "@/lib/transactions/fx-decimal";
import type { ReportingFxSnapshot, ReportingFxStatus } from "@/lib/transactions/fx-types";
import { formatRecordingTime, formatReportingRate, formatTransactionDate, rateSourceLabel, reportingSourceLabel } from "@/lib/transactions/presentation";
import { confirmReportingFxSuggestionAction, retryReportingFxSuggestionAction, saveReportingFxOverrideAction } from "@/app/transactions/actions";
import type { ReportingFxFormState } from "@/lib/transactions/fx-validation";
import type { ReportingFxSuggestion } from "@/lib/transactions/fx-suggestion";
import { NO_RATE_AVAILABLE, RATE_MISSING, RATE_PENDING } from "@/lib/missing-rate-labels";

type Props = {
  transactionId: string;
  amount: string;
  currencyCode: string;
  occurredOn: string;
  transactionStatus: "posted" | "voided";
  snapshot: ReportingFxSnapshot | null;
  history: ReportingFxSnapshot[];
  today: string;
  timezone: string | null;
  // One key per form: a key used by a saved request is never reused for a different one.
  confirmIdempotencyKey: string;
  overrideIdempotencyKey: string;
  returnTo?: string;
  // Server-computed read-only suggestion. Null when opening did not need a lookup.
  suggestion?: ReportingFxSuggestion | null;
};

// Submit button that reflects its own form's pending request: disabled, aria-busy, and a label that says what is happening.
function PendingSubmit({ className, idleLabel, pendingLabel }: { className: string; idleLabel: string; pendingLabel: string }) {
  const { pending } = useFormStatus();
  return (
    <button aria-busy={pending} className={className} disabled={pending} type="submit">
      {pending ? pendingLabel : idleLabel}
    </button>
  );
}

function currentStatus(snapshot: ReportingFxSnapshot | null, currencyCode: string, occurredOn: string, today: string): ReportingFxStatus {
  if (snapshot?.status === "pending_future" && occurredOn <= today) return "unresolved";
  return snapshot?.status ?? (currencyCode !== "JPY" && occurredOn > today ? "pending_future" : "unresolved");
}

// The same three labels as the Dashboard and Accounts (#195, P-029).
function statusLabel(status: ReportingFxStatus): string {
  if (status === "resolved") return "Resolved reference conversion";
  if (status === "pending_future") return `${RATE_PENDING} · future-effective`;
  if (status === "unavailable") return `${NO_RATE_AVAILABLE} · no eligible historical rate`;
  return `${RATE_MISSING} · lookup needs attention`;
}

// "Rate · JPY per $1": the unit uses the currency's own symbol (falls back to the code).
function currencyUnit(currencyCode: string): string {
  try {
    return formatMoney("1", currencyCode).replace(/\d.*$/, "");
  } catch {
    return `${currencyCode} `;
  }
}

function revisionAmount(snapshot: ReportingFxSnapshot): string {
  if (snapshot.status !== "resolved" || snapshot.convertedAmountJpy === null) return statusLabel(snapshot.status);
  return formatMoney(snapshot.convertedAmountJpy, "JPY");
}

// "Fetched Dec 19, 2026, 9:41 AM" in the owner's time zone; manual revisions read "Entered".
function timeLabel(snapshot: ReportingFxSnapshot, timezone: string | null): string {
  const label = snapshot.sourceKind === "manual" ? "Entered" : "Fetched";
  const value = snapshot.fetchedAt ?? snapshot.createdAt;
  if (!timezone || Number.isNaN(Date.parse(value))) return `${label} time unavailable`;
  return `${label} ${formatRecordingTime(value, timezone)}`;
}

function earliestEligibleRateDate(occurredOn: string): string {
  const date = new Date(`${occurredOn}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() - 7);
  return date.toISOString().slice(0, 10);
}

function Chevron() {
  return (
    <svg aria-hidden="true" className="reporting-conversion-chevron" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} viewBox="0 0 24 24">
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

export function ReportingFxPanel({
  transactionId,
  amount,
  currencyCode,
  occurredOn,
  transactionStatus,
  snapshot,
  history,
  today,
  timezone,
  confirmIdempotencyKey,
  overrideIdempotencyKey,
  returnTo = "/transactions",
  suggestion = null,
}: Props) {
  const [state, formAction, pending] = useActionState(
    saveReportingFxOverrideAction,
    {} satisfies ReportingFxFormState,
  );
  const [rate, setRate] = useState("");
  const [editing, setEditing] = useState(false);
  const editTriggerRef = useRef<HTMLButtonElement>(null);
  const restoreEditFocusRef = useRef(false);
  const status = currentStatus(snapshot, currencyCode, occurredOn, today);
  const eligible = occurredOn <= today;
  const canEdit = transactionStatus === "posted" && currencyCode !== "JPY" && eligible;
  const unit = currencyUnit(currencyCode);
  // The offer replaces the static text: a suggested rate, a failed lookup, or an unavailable window. Nothing here is saved.
  const offer: ReportingFxSuggestion | null = snapshot?.status === "resolved" || !canEdit ? null
    : suggestion && suggestion.kind !== "not_applicable" ? suggestion
    : snapshot?.status === "unavailable" ? { kind: "unavailable", requestedOn: occurredOn }
    : null;
  const retryFields = (
    <>
      <input name="returnTo" type="hidden" value={returnTo} />
      <input name="returnScrollTop" type="hidden" value="0" />
      <input name="transactionId" type="hidden" value={transactionId} />
    </>
  );

  // A saved override arrives as a new snapshot: the form closes and the resolved view shows the new revision.
  const [shownSnapshotId, setShownSnapshotId] = useState(snapshot?.id);
  if (snapshot?.id !== shownSnapshotId) {
    setShownSnapshotId(snapshot?.id);
    setEditing(false);
  }

  // Cancel returns focus to the control that opened the form.
  useEffect(() => {
    if (!editing && restoreEditFocusRef.current) {
      restoreEditFocusRef.current = false;
      editTriggerRef.current?.focus();
    }
  }, [editing]);

  function cancelEdit() {
    restoreEditFocusRef.current = true;
    setRate("");
    setEditing(false);
  }

  const rateParts = snapshot?.rateToJpy && snapshot.rateEffectiveOn
    ? formatReportingRate(currencyCode, snapshot.rateToJpy, snapshot.rateEffectiveOn)
    : null;
  let preview: string | null = null;
  if (isPositiveDecimal(rate)) {
    try {
      preview = multiplyDecimalAndRoundToInteger(amount, rate);
    } catch {
      preview = null;
    }
  }

  const editLabel = status === "resolved" ? "Edit rate" : "Edit reporting rate";

  return (
    <section aria-labelledby="reporting-fx-title" className="reporting-conversion">
      <div className="reporting-conversion-head">
        <h3 className="reporting-conversion-title" id="reporting-fx-title">Reporting conversion</h3>
        {!editing && !offer && status !== "resolved" && <p className="reporting-conversion-status">{statusLabel(status)}</p>}
      </div>

      {editing && canEdit ? (
        <form action={formAction} className="reporting-conversion-form" data-draft-guard="true" data-draft-submit="true">
          <input name="returnTo" type="hidden" value={returnTo} />
          <input name="returnScrollTop" type="hidden" value="0" />
          <input name="transactionId" type="hidden" value={transactionId} />
          <input name="idempotencyKey" type="hidden" value={overrideIdempotencyKey} />
          <div>
            <label className="account-field-label" htmlFor={`fx-rate-${transactionId}`}>Rate · JPY per {unit}1</label>
            <input aria-describedby={state.errors?.rate ? `fx-rate-error-${transactionId}` : undefined} aria-invalid={Boolean(state.errors?.rate)} className="account-field-control" id={`fx-rate-${transactionId}`} inputMode="decimal" name="rate" onChange={(event) => setRate(event.target.value)} placeholder="For example, 150.25" required type="text" value={rate} />
            {state.errors?.rate && <p className="account-field-error" id={`fx-rate-error-${transactionId}`}>{state.errors.rate}</p>}
          </div>
          <div>
            <label className="account-field-label" htmlFor={`fx-date-${transactionId}`}>Rate effective date</label>
            <input aria-describedby={state.errors?.effectiveOn ? `fx-date-error-${transactionId}` : undefined} aria-invalid={Boolean(state.errors?.effectiveOn)} className="account-field-control" id={`fx-date-${transactionId}`} max={occurredOn} min={earliestEligibleRateDate(occurredOn)} name="effectiveOn" required type="date" />
            {state.errors?.effectiveOn && <p className="account-field-error" id={`fx-date-error-${transactionId}`}>{state.errors.effectiveOn}</p>}
          </div>
          <div className="reporting-conversion-form-wide">
            <label className="account-field-label" htmlFor={`fx-note-${transactionId}`}>Explanation · required</label>
            <textarea aria-describedby={state.errors?.note ? `fx-note-error-${transactionId}` : undefined} aria-invalid={Boolean(state.errors?.note)} className="account-field-control" id={`fx-note-${transactionId}`} maxLength={500} name="note" placeholder="Reason for the override" required />
            {state.errors?.note && <p className="account-field-error" id={`fx-note-error-${transactionId}`}>{state.errors.note}</p>}
          </div>
          {preview !== null && <p aria-live="polite" className="reporting-conversion-preview reporting-conversion-form-wide">Preview · {amount} {currencyCode} × {rate} = <span>{formatMoney(preview, "JPY")}</span> JPY, rounded per transaction</p>}
          {state.message && <p className="account-form-message reporting-conversion-form-wide" role="alert">{state.message}</p>}
          <div className="reporting-conversion-form-actions reporting-conversion-form-wide">
            <button className="reporting-conversion-edit" onClick={cancelEdit} type="button">Cancel</button>
            <button className="reporting-conversion-button is-secondary" disabled={pending} type="submit">
              {pending ? "Saving FX revision…" : "Save rate"}
            </button>
          </div>
        </form>
      ) : offer?.kind === "found" ? (
        <>
          <p className="reporting-conversion-kicker">Suggested · not saved</p>
          <p className="reporting-conversion-amount">{formatMoney(offer.convertedAmountJpy, "JPY")}</p>
          <p className="reporting-conversion-line">{formatReportingRate(currencyCode, offer.rate, offer.effectiveOn).rate} · {formatTransactionDate(offer.effectiveOn)} · Frankfurter</p>
          <div className="reporting-conversion-actions">
            <form action={confirmReportingFxSuggestionAction}>
              {retryFields}
              <input name="idempotencyKey" type="hidden" value={confirmIdempotencyKey} />
              <input name="rate" type="hidden" value={offer.rate} />
              <input name="effectiveOn" type="hidden" value={offer.effectiveOn} />
              <PendingSubmit className="reporting-conversion-button is-primary" idleLabel="Use this rate" pendingLabel="Saving…" />
            </form>
            <button className="reporting-conversion-button" onClick={() => setEditing(true)} ref={editTriggerRef} type="button">Enter my own</button>
          </div>
        </>
      ) : offer?.kind === "failed" || offer?.kind === "load_failed" ? (
        <>
          <p className="reporting-conversion-lead">{offer.kind === "failed" ? "Couldn't reach Frankfurter" : "Couldn't load the rate. Try again."}</p>
          <div className="reporting-conversion-actions">
            <form action={retryReportingFxSuggestionAction}>
              {retryFields}
              <PendingSubmit className="reporting-conversion-button is-primary" idleLabel="Try again" pendingLabel="Looking up rate…" />
            </form>
            <button className="reporting-conversion-button" onClick={() => setEditing(true)} ref={editTriggerRef} type="button">Enter my own</button>
          </div>
        </>
      ) : offer?.kind === "unavailable" ? (
        <>
          <p className="reporting-conversion-lead">No Frankfurter rate within 7 days of {formatTransactionDate(offer.requestedOn)}</p>
          <div className="reporting-conversion-actions">
            <button className="reporting-conversion-button is-primary" onClick={() => setEditing(true)} ref={editTriggerRef} type="button">Enter rate</button>
            <form action={retryReportingFxSuggestionAction}>
              {retryFields}
              <PendingSubmit className="reporting-conversion-button" idleLabel="Try lookup again" pendingLabel="Looking up rate…" />
            </form>
          </div>
        </>
      ) : status === "resolved" && snapshot ? (
        <>
          <p className="reporting-conversion-amount">
            {snapshot.convertedAmountJpy === null ? "Reference amount unavailable" : formatMoney(snapshot.convertedAmountJpy, "JPY")}
          </p>
          {rateParts && <p className="reporting-conversion-line">{rateParts.rate} · {rateParts.effectiveDate} · <span>{rateSourceLabel(snapshot.sourceKind)}</span></p>}
          <p className="reporting-conversion-meta">{timeLabel(snapshot, timezone)}</p>
          {snapshot.overrideNote && <p className="reporting-conversion-note"><span>Override explanation:</span> {snapshot.overrideNote}</p>}
          {snapshot.providerSources.length > 0 && (
            <details className="reporting-conversion-disclosure">
              <summary>Sources ({snapshot.providerSources.length})<Chevron /></summary>
              <p className="reporting-conversion-body">{snapshot.providerSources.join(", ")}</p>
            </details>
          )}
        </>
      ) : status === "pending_future" ? (
        <p className="reporting-conversion-body">
          This foreign-currency transaction is future-effective. No rate lookup has been made; historical conversion becomes eligible on {occurredOn} in Asia/Tokyo. It does not affect today&apos;s JPY totals or unresolved counts.
        </p>
      ) : status === "unavailable" ? (
        <p className="reporting-conversion-body">
          No Frankfurter observation met the seven-day historical window. Faylo does not substitute a current rate or show ¥0. The native amount remains unchanged.
        </p>
      ) : (
        <p className="reporting-conversion-body">
          No resolved historical conversion is available. A provider error or missing snapshot does not affect the native transaction amount; retry or enter a manual reporting rate.
        </p>
      )}

      {!editing && history.length > 0 && (
        <details className="reporting-conversion-disclosure">
          <summary>Revision history ({history.length})<Chevron /></summary>
          <ol className="reporting-conversion-history">
            {history.map((revision) => {
              const revisionRate = revision.rateToJpy && revision.rateEffectiveOn
                ? formatReportingRate(currencyCode, revision.rateToJpy, revision.rateEffectiveOn)
                : null;
              return (
                <li key={revision.id}>
                  <div className="reporting-conversion-revision-head">
                    <p className="reporting-conversion-revision-title">Revision {revision.revision} · {reportingSourceLabel(revision.sourceKind)}</p>
                    <p className="reporting-conversion-amount-small">{revisionAmount(revision)}</p>
                  </div>
                  {revisionRate && <p className="reporting-conversion-meta">{revisionRate.rate} · {revisionRate.effectiveDate}</p>}
                  <p className="reporting-conversion-meta">{timeLabel(revision, timezone)}</p>
                  {revision.overrideNote && <p className="reporting-conversion-meta">Explanation: {revision.overrideNote}</p>}
                  {revision.resolutionReason && <p className="reporting-conversion-meta">{revision.resolutionReason}</p>}
                </li>
              );
            })}
          </ol>
        </details>
      )}

      {!editing && canEdit && !offer && (
        <button className="reporting-conversion-edit" onClick={() => setEditing(true)} ref={editTriggerRef} type="button">{editLabel}</button>
      )}
    </section>
  );
}
