import { randomUUID } from "node:crypto";
import { ReportingFxPanel } from "@/components/transactions/reporting-fx-panel";
import { suggestTransactionReportingFx } from "@/lib/transactions/fx-service";
import { openNeedsSuggestion, suggestionApplies } from "@/lib/transactions/fx-suggestion";
import type { ReportingFxSnapshot } from "@/lib/transactions/fx-types";

type Props = {
  ownerId: string;
  transactionId: string;
  amount: string;
  currencyCode: string;
  occurredOn: string;
  transactionStatus: "posted" | "voided";
  snapshot: ReportingFxSnapshot | null;
  history: ReportingFxSnapshot[];
  today: string;
  timezone: string | null;
  returnTo: string;
  // True after "Try again" or "Try lookup again": the owner asked for a lookup even from a stored unavailable state.
  lookupRequested: boolean;
};

// Streams behind a Suspense boundary. Only a missing, unresolved or due-pending conversion waits on the provider,
// or any applicable conversion after an explicit retry.
export async function ReportingConversionSection({ ownerId, lookupRequested, ...props }: Props) {
  const applicability = {
    status: props.transactionStatus,
    currencyCode: props.currencyCode,
    occurredOn: props.occurredOn,
    snapshotStatus: props.snapshot?.status ?? null,
    today: props.today,
  };
  const needsLookup = openNeedsSuggestion(applicability) || (lookupRequested && suggestionApplies(applicability));
  const suggestion = needsLookup ? await suggestTransactionReportingFx(ownerId, props.transactionId, { fresh: lookupRequested }) : null;
  // Fresh keys on every server render. The panel is keyed by the stored snapshot, so a saved revision starts a new form.
  // Confirm and override never share a key: an override after "Use this rate" is a different request.
  return (
    <ReportingFxPanel
      confirmIdempotencyKey={randomUUID()}
      key={props.snapshot?.id ?? "none"}
      overrideIdempotencyKey={randomUUID()}
      suggestion={suggestion}
      {...props}
    />
  );
}

// Shown while the suggested rate is fetched. It matches the mockup's loading state.
export function ReportingConversionLoading() {
  return (
    <section aria-labelledby="reporting-fx-title" className="reporting-conversion">
      <div className="reporting-conversion-head">
        <h3 className="reporting-conversion-title" id="reporting-fx-title">Reporting conversion</h3>
      </div>
      <p className="reporting-conversion-quiet">Looking up rate…</p>
    </section>
  );
}
