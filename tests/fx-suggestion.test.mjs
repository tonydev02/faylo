import assert from "node:assert/strict";
import test from "node:test";
import {
  computeSuggestion,
  decideConfirmation,
  frankfurterLookupEnabled,
  openNeedsSuggestion,
  sameSuggestion,
} from "../src/lib/transactions/fx-suggestion.ts";

const TODAY = "2026-12-20";
const base = {
  amount: "10.01",
  currencyCode: "USD",
  occurredOn: "2026-12-18",
  status: "posted",
  snapshotStatus: null,
  today: TODAY,
};

// Stubs record every call so tests can prove that a cache hit never reaches the provider.
function stubs({ cached = null, lookup = null } = {}) {
  const calls = { cache: 0, lookup: 0 };
  return {
    calls,
    readCache: async () => {
      calls.cache += 1;
      return cached;
    },
    lookup: async () => {
      calls.lookup += 1;
      if (lookup === null) throw new Error("the provider must not be called");
      return lookup;
    },
  };
}

const cachedRate = {
  rate: "151.25",
  effectiveOn: "2026-12-17",
  fetchedAt: "2026-12-19T00:41:00.000Z",
  providers: ["ECB", "BOJ"],
};

function foundLookup(rate = "151.25", effectiveOn = "2026-12-17") {
  return {
    kind: "found",
    selected: { effectiveOn, rate, providers: ["ECB"] },
    observations: [{ effectiveOn, rate, providers: ["ECB"] }],
    requestedFrom: "2026-12-11",
    requestedThrough: "2026-12-18",
    fetchedAt: "2026-12-20T01:00:00.000Z",
  };
}

test("a cached rate is suggested without calling the provider and converts to whole yen", async () => {
  const provider = stubs({ cached: cachedRate });
  const outcome = await computeSuggestion({ ...base, readCache: provider.readCache, lookup: provider.lookup });
  assert.deepEqual(outcome.suggestion, {
    kind: "found",
    rate: "151.25",
    effectiveOn: "2026-12-17",
    fetchedAt: "2026-12-19T00:41:00.000Z",
    providers: ["ECB", "BOJ"],
    convertedAmountJpy: "1514",
  });
  assert.equal(outcome.lookup, undefined, "a cache hit has no live lookup to write back");
  assert.equal(provider.calls.lookup, 0);
});

test("a live Frankfurter observation is suggested and returned for the confirm step", async () => {
  const lookup = foundLookup();
  const provider = stubs({ lookup });
  const outcome = await computeSuggestion({ ...base, readCache: provider.readCache, lookup: provider.lookup });
  assert.deepEqual(outcome.suggestion, {
    kind: "found",
    rate: "151.25",
    effectiveOn: "2026-12-17",
    fetchedAt: "2026-12-20T01:00:00.000Z",
    providers: ["ECB"],
    convertedAmountJpy: "1514",
  });
  assert.equal(outcome.lookup, lookup);
  assert.equal(provider.calls.lookup, 1);
});

test("no eligible observation is an unavailable suggestion for the economic date", async () => {
  const unavailable = {
    kind: "unavailable",
    reason: "no_eligible_historical_rate",
    observations: [],
    requestedFrom: "2026-12-11",
    requestedThrough: "2026-12-18",
    fetchedAt: "2026-12-20T01:00:00.000Z",
  };
  const outcome = await computeSuggestion({ ...base, ...stubs({ lookup: unavailable }) });
  assert.deepEqual(outcome.suggestion, { kind: "unavailable", requestedOn: "2026-12-18" });
});

test("a provider failure is a failed suggestion, never a zero or a saved outcome", async () => {
  const outcome = await computeSuggestion({ ...base, ...stubs({ lookup: { kind: "unresolved", reason: "frankfurter_request_failed" } }) });
  assert.deepEqual(outcome.suggestion, { kind: "failed" });
  assert.equal(outcome.lookup, undefined);
});

test("voided, JPY, future-effective and already resolved transactions are not applicable and call nothing", async () => {
  const cases = [
    { ...base, status: "voided" },
    { ...base, currencyCode: "JPY", amount: "1200" },
    { ...base, occurredOn: "2026-12-21" },
    { ...base, snapshotStatus: "resolved" },
  ];
  for (const input of cases) {
    const provider = stubs({ cached: cachedRate, lookup: foundLookup() });
    const outcome = await computeSuggestion({ ...input, readCache: provider.readCache, lookup: provider.lookup });
    assert.deepEqual(outcome.suggestion, { kind: "not_applicable" });
    assert.deepEqual(provider.calls, { cache: 0, lookup: 0 });
  }
});

test("a pending-future snapshot whose economic date is today is applicable", async () => {
  const provider = stubs({ lookup: foundLookup("151.25", TODAY) });
  const outcome = await computeSuggestion({ ...base, occurredOn: TODAY, snapshotStatus: "pending_future", readCache: provider.readCache, lookup: provider.lookup });
  assert.equal(outcome.suggestion.kind, "found");
  assert.equal(provider.calls.lookup, 1);
});

test("a stored unavailable snapshot can be looked up again when the owner asks", async () => {
  const provider = stubs({ cached: cachedRate });
  const outcome = await computeSuggestion({ ...base, snapshotStatus: "unavailable", readCache: provider.readCache, lookup: provider.lookup });
  assert.equal(outcome.suggestion.kind, "found");
});

test("whole-yen conversion rounds half away from zero, as the database does", async () => {
  const half = await computeSuggestion({ ...base, amount: "1", readCache: async () => ({ ...cachedRate, rate: "1.5" }), lookup: async () => null });
  assert.equal(half.suggestion.convertedAmountJpy, "2");
  const below = await computeSuggestion({ ...base, amount: "0.4", readCache: async () => ({ ...cachedRate, rate: "2.4" }), lookup: async () => null });
  assert.equal(below.suggestion.convertedAmountJpy, "1");
});

test("the open-time lookup covers missing, unresolved and pending-but-due snapshots only", () => {
  const open = (overrides) => openNeedsSuggestion({ ...base, snapshotStatus: null, ...overrides });
  assert.equal(open({}), true);
  assert.equal(open({ snapshotStatus: "unresolved" }), true);
  assert.equal(open({ snapshotStatus: "pending_future", occurredOn: TODAY }), true);
  assert.equal(open({ snapshotStatus: "unavailable" }), false, "a stored unavailable snapshot never triggers a lookup on open");
  assert.equal(open({ snapshotStatus: "resolved" }), false);
  assert.equal(open({ snapshotStatus: "pending_future", occurredOn: "2026-12-21" }), false);
  assert.equal(open({ occurredOn: "2026-12-21" }), false);
  assert.equal(open({ status: "voided" }), false);
  assert.equal(open({ currencyCode: "JPY" }), false);
});

test("a confirmed suggestion matches only the same rate string and rate date", () => {
  const shown = { rate: "151.25", effectiveOn: "2026-12-17" };
  const same = { kind: "found", rate: "151.25", effectiveOn: "2026-12-17", fetchedAt: "x", providers: [], convertedAmountJpy: "1514" };
  assert.equal(sameSuggestion(same, shown), true);
  assert.equal(sameSuggestion({ ...same, rate: "151.26" }, shown), false);
  assert.equal(sameSuggestion({ ...same, rate: "151.250" }, shown), false, "the comparison is on the exact decimal string");
  assert.equal(sameSuggestion({ ...same, effectiveOn: "2026-12-16" }, shown), false);
  assert.equal(sameSuggestion({ kind: "unavailable", requestedOn: "2026-12-18" }, shown), false);
  assert.equal(sameSuggestion({ kind: "failed" }, shown), false);
});

test("confirmation saves only when the re-run suggestion matches and the snapshot is not resolved", () => {
  const shown = { rate: "151.25", effectiveOn: "2026-12-17" };
  const found = (rate, effectiveOn) => ({ suggestion: { kind: "found", rate, effectiveOn, fetchedAt: "x", providers: [], convertedAmountJpy: "1514" } });
  assert.equal(decideConfirmation({ snapshotStatus: null, outcome: found("151.25", "2026-12-17"), shown }), "save");
  assert.equal(decideConfirmation({ snapshotStatus: "unavailable", outcome: found("151.25", "2026-12-17"), shown }), "save");
  assert.equal(decideConfirmation({ snapshotStatus: null, outcome: found("151.30", "2026-12-17"), shown }), "changed");
  assert.equal(decideConfirmation({ snapshotStatus: "resolved", outcome: found("151.25", "2026-12-17"), shown }), "skipped");
  assert.equal(decideConfirmation({ snapshotStatus: null, outcome: { suggestion: { kind: "failed" } }, shown }), "skipped");
  assert.equal(decideConfirmation({ snapshotStatus: null, outcome: { suggestion: { kind: "unavailable", requestedOn: "2026-12-18" } }, shown }), "skipped");
  assert.equal(decideConfirmation({ snapshotStatus: null, outcome: { suggestion: { kind: "not_applicable" } }, shown }), "skipped");
});

test("the provider is switched off for tests only by the explicit disabled setting", () => {
  assert.equal(frankfurterLookupEnabled({}), true);
  assert.equal(frankfurterLookupEnabled({ FAYLO_FX_PROVIDER_REFRESH: "enabled" }), true);
  assert.equal(frankfurterLookupEnabled({ FAYLO_FX_PROVIDER_REFRESH: "disabled" }), false);
});
