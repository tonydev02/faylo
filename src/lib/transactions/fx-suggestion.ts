// Pure suggestion rules for historical reporting FX. No database, no provider calls and no "server-only" import:
// the server wiring in fx-service.ts supplies the cache reader and the live lookup.
import { multiplyDecimalAndRoundToInteger } from "./fx-decimal.ts";
import type { FrankfurterLookup } from "./fx-provider.ts";
import type { ReportingFxStatus } from "./fx-types.ts";

export type ReportingFxSuggestion =
  | { kind: "found"; rate: string; effectiveOn: string; fetchedAt: string; providers: string[]; convertedAmountJpy: string }
  | { kind: "unavailable"; requestedOn: string }
  | { kind: "failed" }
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

export type ConfirmDecision = "save" | "changed" | "skipped";

export function decideConfirmation(input: {
  snapshotStatus: ReportingFxStatus | null;
  outcome: Pick<SuggestionOutcome, "suggestion">;
  shown: { rate: string; effectiveOn: string };
}): ConfirmDecision {
  if (input.snapshotStatus === "resolved") return "skipped";
  if (input.outcome.suggestion.kind !== "found") return "skipped";
  return sameSuggestion(input.outcome.suggestion, input.shown) ? "save" : "changed";
}

// Only "disabled" turns the live provider off. Browser runs and review captures set it so tests never call Frankfurter.
export function frankfurterLookupEnabled(env: Record<string, string | undefined>): boolean {
  return env.FAYLO_FX_PROVIDER_REFRESH !== "disabled";
}
