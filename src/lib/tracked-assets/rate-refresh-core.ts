import { lookupFrankfurterRate, type FrankfurterLookup } from "../transactions/fx-provider.ts";
import { dateInTimezone } from "../transactions/presentation.ts";
import type { TrackedAssetRateInput } from "./conversion.ts";
import { CALENDAR_DATE_PATTERN, CURRENCY_CODE_PATTERN } from "../validation-patterns.ts";

// Dashboard budget for all Frankfurter requests together. A slow or failed request falls back to the cached rate.
export const FX_REFRESH_BUDGET_MS = 1500;


export type CachedRate = { rate: string; effectiveOn: string; fetchedAt: string };
export type FoundLookup = Extract<FrankfurterLookup, { kind: "found" }>;

// Everything the refresh touches from outside: the database, the provider, the transport, the budget.
// Tests inject fakes; the server wrapper (rate-refresh.ts) supplies Supabase.
export type RateRefreshDependencies = {
  readLatestCachedRates(currencyCodes: readonly string[]): Promise<unknown>;
  claimDailyRefresh(currencyCode: string, claimOn: string): Promise<boolean>;
  recordObservations(currencyCode: string, lookup: FoundLookup): Promise<void>;
  fetch: typeof fetch;
  lookupRate?: typeof lookupFrankfurterRate;
  budgetMs?: number;
  createBudgetSignal?: (milliseconds: number) => AbortSignal;
  // False serves cached rates only: no claim and no provider request. Browser tests and review captures use it.
  refreshEnabled?: boolean;
};

export type RateRefreshInput = {
  currencyCodes: readonly string[];
  // Owner-local calendar date. Staleness and the once-per-day claim both use it, so no hidden clock is read.
  today: string;
  timezone: string;
};

function normalizeCodes(codes: readonly string[]): string[] {
  return [...new Set(codes)].filter((code) => CURRENCY_CODE_PATTERN.test(code) && code !== "JPY").sort();
}

// Malformed rows are skipped rather than failing the Dashboard.
export function parseLatestRows(data: unknown): Map<string, CachedRate & { currencyCode: string }> {
  const latest = new Map<string, CachedRate & { currencyCode: string }>();
  if (!Array.isArray(data)) return latest;
  for (const row of data as Record<string, unknown>[]) {
    if (typeof row.base_currency !== "string" || !CURRENCY_CODE_PATTERN.test(row.base_currency)
      || typeof row.rate !== "string" || typeof row.effective_on !== "string" || !CALENDAR_DATE_PATTERN.test(row.effective_on)
      || typeof row.fetched_at !== "string") continue;
    latest.set(row.base_currency, {
      currencyCode: row.base_currency,
      rate: row.rate,
      effectiveOn: row.effective_on,
      fetchedAt: row.fetched_at,
    });
  }
  return latest;
}

function fetchedOnOwnerDate(fetchedAt: string, timezone: string, today: string): boolean {
  try {
    return dateInTimezone(new Date(fetchedAt), timezone) === today;
  } catch {
    return false;
  }
}

// Shares one budget across all requests. Each request is aborted when the budget ends, and retry waits stop early too.
function budgetedDependencies(deps: RateRefreshDependencies) {
  const budget = (deps.createBudgetSignal ?? ((milliseconds: number) => AbortSignal.timeout(milliseconds)))(deps.budgetMs ?? FX_REFRESH_BUDGET_MS);
  const fetcher: typeof fetch = (url, init) => deps.fetch(url, {
    ...init,
    signal: init?.signal ? AbortSignal.any([init.signal, budget]) : budget,
  });
  const sleep = (milliseconds: number) => new Promise<void>((resolve) => {
    if (budget.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(resolve, milliseconds);
    budget.addEventListener("abort", () => {
      clearTimeout(timer);
      resolve();
    }, { once: true });
  });
  return { fetcher, sleep };
}

// Resolves each currency's rate for the Tracked Assets total. It never throws: whatever it cannot resolve
// is left out, and the conversion states the exclusion.
export async function refreshTrackedAssetRates(input: RateRefreshInput, deps: RateRefreshDependencies): Promise<TrackedAssetRateInput[]> {
  const codes = normalizeCodes(input.currencyCodes);
  if (codes.length === 0) return [];

  let latest: Map<string, CachedRate & { currencyCode: string }>;
  try {
    latest = parseLatestRows(await deps.readLatestCachedRates(codes));
  } catch {
    latest = new Map();
  }

  const { fetcher, sleep } = budgetedDependencies(deps);
  const lookupRate = deps.lookupRate ?? lookupFrankfurterRate;

  const fallback = (code: string): TrackedAssetRateInput | null => {
    const cached = latest.get(code);
    return cached ? { currencyCode: code, rate: cached.rate, effectiveOn: cached.effectiveOn } : null;
  };

  const resolveOne = async (code: string): Promise<TrackedAssetRateInput | null> => {
    const cached = latest.get(code);
    if (deps.refreshEnabled === false) return fallback(code);
    if (cached && fetchedOnOwnerDate(cached.fetchedAt, input.timezone, input.today)) return fallback(code);

    // The claim is taken before the request, so a failed or slow request is not retried until the next owner-local day.
    let claimed = false;
    try {
      claimed = await deps.claimDailyRefresh(code, input.today);
    } catch {
      claimed = false;
    }
    if (!claimed) return fallback(code);

    let lookup: FrankfurterLookup;
    try {
      // One attempt only: the day's claim is spent, so a transient failure is not retried until tomorrow.
      lookup = await lookupRate(code, input.today, { fetcher, sleep, maxAttempts: 1 });
    } catch {
      return fallback(code);
    }
    if (lookup.kind !== "found") return fallback(code);

    try {
      await deps.recordObservations(code, lookup);
    } catch {
      // Caching is best effort: the fetched rate is still used for this render.
    }
    return { currencyCode: code, rate: lookup.selected.rate, effectiveOn: lookup.selected.effectiveOn };
  };

  const resolved = await Promise.all(codes.map(resolveOne));
  return resolved.filter((rate): rate is TrackedAssetRateInput => rate !== null);
}
