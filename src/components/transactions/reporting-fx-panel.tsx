"use client";

import { useState } from "react";
import { useActionState } from "react";
import { formatMoney } from "@/lib/accounts/money";
import { multiplyDecimalAndRoundToInteger, isPositiveDecimal } from "@/lib/transactions/fx-decimal";
import type { ReportingFxSnapshot, ReportingFxStatus } from "@/lib/transactions/fx-types";
import { formatRecordingTime, formatReportingRate, reportingSourceLabel } from "@/lib/transactions/presentation";
import { retryReportingFxAction, saveReportingFxOverrideAction } from "@/app/transactions/actions";
import type { ReportingFxFormState } from "@/lib/transactions/fx-validation";

type Props = {
  transactionId: string;
  amount: string;
  currencyCode: string;
  occurredOn: string;
  transactionStatus: "posted" | "voided";
  snapshot: ReportingFxSnapshot | null;
  history: ReportingFxSnapshot[];
  today: string;
  timezone: string;
  idempotencyKey: string;
  returnTo?: string;
};

function currentStatus(snapshot: ReportingFxSnapshot | null, currencyCode: string, occurredOn: string, today: string): ReportingFxStatus {
  if (snapshot?.status === "pending_future" && occurredOn <= today) return "unresolved";
  return snapshot?.status ?? (currencyCode !== "JPY" && occurredOn > today ? "pending_future" : "unresolved");
}

function statusLabel(status: ReportingFxStatus): string {
  if (status === "resolved") return "Resolved reference conversion";
  if (status === "pending_future") return "Pending · future-effective";
  if (status === "unavailable") return "Unavailable · no eligible historical rate";
  return "Unresolved · lookup needs attention";
}

function revisionAmount(snapshot: ReportingFxSnapshot): string {
  if (snapshot.status !== "resolved" || snapshot.convertedAmountJpy === null) return statusLabel(snapshot.status);
  return formatMoney(snapshot.convertedAmountJpy, "JPY");
}

// "Fetched Dec 19, 2026, 9:41 AM" in the owner's time zone; manual revisions read "Entered".
function timeLabel(snapshot: ReportingFxSnapshot, timezone: string): string {
  const label = snapshot.sourceKind === "manual" ? "Entered" : "Fetched";
  const value = snapshot.fetchedAt ?? snapshot.createdAt;
  if (Number.isNaN(Date.parse(value))) return `${label} time unavailable`;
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
  idempotencyKey,
  returnTo = "/transactions",
}: Props) {
  const [state, formAction, pending] = useActionState(
    saveReportingFxOverrideAction,
    {} satisfies ReportingFxFormState,
  );
  const [rate, setRate] = useState("");
  const [formKey] = useState(idempotencyKey);
  const status = currentStatus(snapshot, currencyCode, occurredOn, today);
  const eligible = occurredOn <= today;
  const canEdit = transactionStatus === "posted" && currencyCode !== "JPY" && eligible;
  const canRetry = canEdit && (status === "unavailable" || status === "unresolved");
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

  return (
    <section aria-labelledby="reporting-fx-title" className="reporting-conversion">
      <div className="reporting-conversion-head">
        <h3 className="reporting-conversion-title" id="reporting-fx-title">Reporting conversion</h3>
        <p className="reporting-conversion-status">{statusLabel(status)}</p>
      </div>

      {status === "resolved" && snapshot ? (
        <>
          <p className="reporting-conversion-amount">
            {snapshot.convertedAmountJpy === null ? "Reference amount unavailable" : formatMoney(snapshot.convertedAmountJpy, "JPY")}
          </p>
          {rateParts && <p className="reporting-conversion-line">{rateParts.rate} · {rateParts.effectiveDate} · <span>{reportingSourceLabel(snapshot.sourceKind)}</span></p>}
          <p className="reporting-conversion-meta">{timeLabel(snapshot, timezone)}</p>
          <p className="reporting-conversion-meta">JPY equivalent · the original {currencyCode} amount remains primary.</p>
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

      {canRetry && (
        <form action={retryReportingFxAction} className="reporting-conversion-actions" data-draft-guard="true" data-draft-submit="true">
          <input name="returnTo" type="hidden" value={returnTo} />
          <input name="returnScrollTop" type="hidden" value="0" />
          <input name="transactionId" type="hidden" value={transactionId} />
          <button className="reporting-conversion-button" type="submit">
            Retry historical lookup
          </button>
        </form>
      )}

      {history.length > 0 && (
        <details className="reporting-conversion-disclosure">
          <summary>Revision history · {history.length} {history.length === 1 ? "revision" : "revisions"}<Chevron /></summary>
          <ol className="reporting-conversion-history">
            {history.map((revision) => {
              const revisionRate = revision.rateToJpy && revision.rateEffectiveOn
                ? formatReportingRate(currencyCode, revision.rateToJpy, revision.rateEffectiveOn)
                : null;
              return (
                <li key={revision.id}>
                  <div className="reporting-conversion-revision-head">
                    <p>Revision {revision.revision} · {reportingSourceLabel(revision.sourceKind)}</p>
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

      {canEdit && (
        <details className="reporting-conversion-disclosure reporting-conversion-override">
          <summary className="reporting-conversion-link">{status === "resolved" ? "Edit rate" : "Edit reporting rate"}</summary>
          <form action={formAction} className="reporting-conversion-form" data-draft-guard="true" data-draft-submit="true">
            <input name="returnTo" type="hidden" value={returnTo} />
            <input name="returnScrollTop" type="hidden" value="0" />
            <input name="transactionId" type="hidden" value={transactionId} />
            <input name="idempotencyKey" type="hidden" value={formKey} />
            <div>
              <label className="account-field-label" htmlFor={`fx-rate-${transactionId}`}>JPY per 1 {currencyCode}</label>
              <input aria-invalid={Boolean(state.errors?.rate)} className="account-field-control" id={`fx-rate-${transactionId}`} inputMode="decimal" name="rate" onChange={(event) => setRate(event.target.value)} placeholder="For example, 150.25" required type="text" value={rate} />
              {state.errors?.rate && <p className="account-field-error">{state.errors.rate}</p>}
            </div>
            <div>
              <label className="account-field-label" htmlFor={`fx-date-${transactionId}`}>Rate effective date</label>
              <input aria-invalid={Boolean(state.errors?.effectiveOn)} className="account-field-control" id={`fx-date-${transactionId}`} max={occurredOn} min={earliestEligibleRateDate(occurredOn)} name="effectiveOn" required type="date" />
              {state.errors?.effectiveOn && <p className="account-field-error">{state.errors.effectiveOn}</p>}
            </div>
            <div className="reporting-conversion-form-wide">
              <label className="account-field-label" htmlFor={`fx-note-${transactionId}`}>Why are you overriding the reporting rate?</label>
              <textarea aria-invalid={Boolean(state.errors?.note)} className="account-field-control" id={`fx-note-${transactionId}`} maxLength={500} name="note" placeholder="Explain the reference-rate correction" required />
              {state.errors?.note && <p className="account-field-error">{state.errors.note}</p>}
            </div>
            {preview !== null && <p aria-live="polite" className="reporting-conversion-preview reporting-conversion-form-wide">Preview · {amount} {currencyCode} × {rate} = <span>{formatMoney(preview, "JPY")}</span> JPY, rounded per transaction</p>}
            {state.message && <p className="account-form-message reporting-conversion-form-wide" role="alert">{state.message}</p>}
            <div className="reporting-conversion-form-wide">
              <button className="reporting-conversion-button" disabled={pending} type="submit">
                {pending ? "Saving FX revision…" : "Save manual reporting rate"}
              </button>
            </div>
          </form>
        </details>
      )}
    </section>
  );
}
