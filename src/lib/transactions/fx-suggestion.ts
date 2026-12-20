// Pure suggestion rules for historical reporting FX. No database, no provider calls and no "server-only" import:
// the server wiring in fx-service.ts supplies the cache reader and the live lookup.
import { multiplyDecimalAndRoundToInteger } from "./fx-decimal.ts";
import type { FrankfurterLookup } from "./fx-provider.ts";
import type { ReportingFxSource, ReportingFxStatus } from "./fx-types.ts";

export type ReportingFxSuggestion =
  | { kind: "found"; rate: string; effectiveOn: string; fetchedAt: string; providers: string[]; convertedAmountJpy: string }
  | { kind: "unavailable"; requestedOn: string }
  | { kind: "failed" }
  // The transaction could not be loaded (provider or database error). Distinct from not_applicable, which means nothing to offer.
  | { kind: "load_failed" }
  | { kind: "not_applicable" };

export type CachedRate = { rate: string; effectiveOn: string; fetchedAt: string; providers: string[] };

export type SuggestionOutcome = {
  suggestion: ReportingFxSuggestion;
  // Set only when the suggestion came from a live lookup. Confirming it writes that lookup's cache rows.
  lookup?: Extract<FrankfurterLookup, { kind: "found" | "unavailable" }>;
};

export type ApplicabilityInput = {
  currencyCode: string;
  occurredOn: string;
  status: "posted" | "voided";
  snapshotStatus: ReportingFxStatus | null;
  today: string;
};

export type SuggestionInput = ApplicabilityInput & { amount: string };

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

export function isDateOnly(value: string): boolean {
  if (!DATE_ONLY.test(value)) return false;
  const milliseconds = Date.parse(`${value}T00:00:00.000Z`);
  return Number.isFinite(milliseconds) && new Date(milliseconds).toISOString().slice(0, 10) === value;
}

// A suggestion exists for a posted, foreign-currency event whose economic date is today or earlier and that is not resolved.
export function suggestionApplies(input: ApplicabilityInput): boolean {
  return input.status === "posted"
    && input.currencyCode !== "JPY"
    && input.occurredOn <= input.today
    && input.snapshotStatus !== "resolved";
}

// Opening a transaction looks up a rate only when none has been saved yet, or the saved state is unresolved or due pending.
// A stored unavailable snapshot is shown as it is; the owner asks for another lookup explicitly.
export function openNeedsSuggestion(input: ApplicabilityInput): boolean {
  if (!suggestionApplies(input)) return false;
  return input.snapshotStatus === null || input.snapshotStatus === "unresolved" || input.snapshotStatus === "pending_future";
}

export async function computeSuggestion(input: SuggestionInput & {
  readCache: () => Promise<CachedRate | null>;
  lookup: () => Promise<FrankfurterLookup>;
}): Promise<SuggestionOutcome> {
  if (!suggestionApplies(input)) return { suggestion: { kind: "not_applicable" } };

  const cached = await input.readCache();
  if (cached) return { suggestion: found(input.amount, cached.rate, cached.effectiveOn, cached.fetchedAt, cached.providers) };

  const result = await input.lookup();
  if (result.kind === "found") {
    return {
      suggestion: found(input.amount, result.selected.rate, result.selected.effectiveOn, result.fetchedAt, result.selected.providers),
      lookup: result,
    };
  }
  if (result.kind === "unavailable") return { suggestion: { kind: "unavailable", requestedOn: input.occurredOn }, lookup: result };
  return { suggestion: { kind: "failed" } };
}

function found(amount: string, rate: string, effectiveOn: string, fetchedAt: string, providers: string[]): ReportingFxSuggestion {
  return {
    kind: "found",
    rate,
    effectiveOn,
    fetchedAt,
    providers,
    convertedAmountJpy: multiplyDecimalAndRoundToInteger(amount, rate),
  };
}

// The confirm step compares the exact rate string and rate date the owner saw with a fresh suggestion.
export function sameSuggestion(suggestion: ReportingFxSuggestion, shown: { rate: string; effectiveOn: string }): boolean {
  return suggestion.kind === "found" && suggestion.rate === shown.rate && suggestion.effectiveOn === shown.effectiveOn;
}

// The stored snapshot as the confirm step sees it.
export type ConfirmSnapshot = {
  id: string;
  status: ReportingFxStatus;
  sourceKind: ReportingFxSource;
  rateToJpy: string | null;
  rateEffectiveOn: string | null;
} | null;

// save: write the automatic revision. saved_earlier: the same automatic rate is already the stored revision (a repeat), nothing to write.
// changed: the provider now returns a different rate. unconfirmed: the re-run failed or had no rate. already_resolved: a rate is
// stored that is not this confirmation (for example a manual override). not_applicable: nothing to offer any more.
export type ConfirmDecision = "save" | "saved_earlier" | "changed" | "unconfirmed" | "already_resolved" | "not_applicable";

export function decideConfirmation(input: {
  snapshot: ConfirmSnapshot;
  outcome: Pick<SuggestionOutcome, "suggestion">;
  shown: { rate: string; effectiveOn: string };
}): ConfirmDecision {
  const stored = input.snapshot;
  if (stored?.status === "resolved") {
    const sameAutomatic = stored.sourceKind === "frankfurter_blended"
      && stored.rateToJpy === input.shown.rate
      && stored.rateEffectiveOn === input.shown.effectiveOn;
    return sameAutomatic ? "saved_earlier" : "already_resolved";
  }
  const { suggestion } = input.outcome;
  if (suggestion.kind === "not_applicable") return "not_applicable";
  if (suggestion.kind === "found") return sameSuggestion(suggestion, input.shown) ? "save" : "changed";
  return "unconfirmed";
}

// After the write, the stored latest revision must be the automatic one this confirm just wrote. The RPC also returns an id
// when the latest revision is manual (or the write was a replay), so the reloaded snapshot decides.
export type WriteOutcome = "saved" | "already_resolved" | "save_failed";

export function outcomeAfterWrite(input: { writtenId: string | null; reloaded: ConfirmSnapshot }): WriteOutcome {
  if (input.writtenId === null) return "save_failed";
  const stored = input.reloaded;
  if (stored?.id === input.writtenId && stored.status === "resolved" && stored.sourceKind === "frankfurter_blended") return "saved";
  if (stored?.status === "resolved") return "already_resolved";
  return "save_failed";
}

// Read-only suggestion from a transaction load. A load error is reported as load_failed; a missing transaction as not_applicable.
export async function suggestFromLoad<T>(
  load: () => Promise<T | null>,
  suggest: (transaction: T) => Promise<SuggestionOutcome>,
): Promise<ReportingFxSuggestion> {
  let transaction: T | null;
  try {
    transaction = await load();
  } catch {
    return { kind: "load_failed" };
  }
  if (transaction === null) return { kind: "not_applicable" };
  try {
    return (await suggest(transaction)).suggestion;
  } catch {
    return { kind: "failed" };
  }
}

// Only "disabled" turns the live provider off. Browser runs and review captures set it so tests never call Frankfurter.
export function frankfurterLookupEnabled(env: Record<string, string | undefined>): boolean {
  return env.FAYLO_FX_PROVIDER_REFRESH !== "disabled";
}
