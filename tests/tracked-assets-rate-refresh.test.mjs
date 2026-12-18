import assert from "node:assert/strict";
import test from "node:test";
import { refreshTrackedAssetRates } from "../src/lib/tracked-assets/rate-refresh-core.ts";

const TODAY = "2026-12-18";
const TIMEZONE = "Asia/Tokyo";
// Fetched on the owner's previous local day (Dec 17 19:00 JST), so it needs a refresh today.
const FETCHED_YESTERDAY = "2026-12-17T10:00:00Z";
// Fetched earlier today in the owner's timezone.
const FETCHED_TODAY = "2026-12-18T01:00:00Z";

const frankfurterBody = (rate, date = TODAY) => JSON.stringify([
  { date, base: "USD", quote: "JPY", rate, providers: [{ key: "ECB" }] },
]);

// A fetch that answers like Frankfurter, recording every URL it is asked for.
function answeringFetch(body) {
  const urls = [];
  const fetch = async (url) => {
    urls.push(String(url));
    return new Response(body, { status: 200, headers: { "content-type": "application/json" } });
  };
  return { fetch, urls };
}

// A fetch that never answers unless its signal aborts, like a slow provider.
function hangingFetch() {
  const urls = [];
  const fetch = (url, init) => {
    urls.push(String(url));
    return new Promise((_resolve, reject) => {
      const abort = () => reject(new Error("aborted"));
      if (init.signal.aborted) abort();
      else init.signal.addEventListener("abort", abort, { once: true });
    });
  };
  return { fetch, urls };
}

function failingFetch() {
  const urls = [];
  const fetch = async (url) => {
    urls.push(String(url));
    throw new TypeError("network down");
  };
  return { fetch, urls };
}

const cachedUsd = (fetchedAt = FETCHED_YESTERDAY) => ({ currencyCode: "USD", rate: "150.1", effectiveOn: "2026-12-15", fetchedAt });

// Records every dependency call so tests can assert the claim-before-fetch order and the call counts.
function dependencies({ latest = [], claimed = true, fetch: transport, budgetMs } = {}) {
  const calls = [];
  const deps = {
    readLatestCachedRates: async (codes) => {
      calls.push(["read", [...codes]]);
      // Same row shape as get_latest_reporting_fx_rates.
      return latest.map((row) => ({
        base_currency: row.currencyCode,
        rate: row.rate,
        effective_on: row.effectiveOn,
        fetched_at: row.fetchedAt,
      }));
    },
    claimDailyRefresh: async (code, day) => {
      calls.push(["claim", code, day]);
      return typeof claimed === "function" ? claimed(code) : claimed;
    },
    recordObservations: async (code, lookup) => {
      calls.push(["record", code, lookup.selected.rate]);
    },
    fetch: transport.fetch,
  };
  if (budgetMs !== undefined) deps.budgetMs = budgetMs;
  return { deps, calls };
}

test("a rate already fetched on today's owner-local date is used without claiming or fetching", async () => {
  const transport = answeringFetch(frankfurterBody("999"));
  const { deps, calls } = dependencies({ latest: [cachedUsd(FETCHED_TODAY)], fetch: transport });

  const rates = await refreshTrackedAssetRates({ currencyCodes: ["USD"], today: TODAY, timezone: TIMEZONE }, deps);

  assert.deepEqual(rates, [{ currencyCode: "USD", rate: "150.1", effectiveOn: "2026-12-15" }]);
  assert.deepEqual(calls.filter(([name]) => name === "claim"), []);
  assert.deepEqual(transport.urls, []);
});

test("an older cached rate is refreshed by claiming the day, fetching once, and recording the window", async () => {
  const transport = answeringFetch(frankfurterBody("153.2"));
  const { deps, calls } = dependencies({ latest: [cachedUsd()], fetch: transport });

  const rates = await refreshTrackedAssetRates({ currencyCodes: ["USD"], today: TODAY, timezone: TIMEZONE }, deps);

  assert.deepEqual(rates, [{ currencyCode: "USD", rate: "153.2", effectiveOn: TODAY }]);
  assert.deepEqual(calls.map(([name]) => name), ["read", "claim", "record"]);
  assert.equal(transport.urls.length, 1);
  assert.deepEqual(calls.find(([name]) => name === "claim"), ["claim", "USD", TODAY]);
});

test("a claim already taken today means no fetch, and the cached rate with its date is used", async () => {
  const transport = answeringFetch(frankfurterBody("153.2"));
  const { deps, calls } = dependencies({ latest: [cachedUsd()], claimed: false, fetch: transport });

  const rates = await refreshTrackedAssetRates({ currencyCodes: ["USD"], today: TODAY, timezone: TIMEZONE }, deps);

  assert.deepEqual(rates, [{ currencyCode: "USD", rate: "150.1", effectiveOn: "2026-12-15" }]);
  assert.deepEqual(transport.urls, []);
  assert.equal(calls.some(([name]) => name === "record"), false);
});

test("a failed fetch falls back to the last cached rate and its date, and other currencies still resolve", async () => {
  const transport = failingFetch();
  const eur = { currencyCode: "EUR", rate: "170.0", effectiveOn: "2026-12-18", fetchedAt: FETCHED_TODAY };
  const { deps, calls } = dependencies({ latest: [cachedUsd(), eur], fetch: transport });

  const rates = await refreshTrackedAssetRates({ currencyCodes: ["USD", "EUR"], today: TODAY, timezone: TIMEZONE }, deps);

  assert.deepEqual(rates.sort((a, b) => a.currencyCode.localeCompare(b.currencyCode)), [
    { currencyCode: "EUR", rate: "170.0", effectiveOn: "2026-12-18" },
    { currencyCode: "USD", rate: "150.1", effectiveOn: "2026-12-15" },
  ]);
  assert.equal(calls.some(([name]) => name === "record"), false);
});

test("a slow fetch is cut off at the budget and falls back to the cached rate", async () => {
  const transport = hangingFetch();
  const { deps } = dependencies({ latest: [cachedUsd()], fetch: transport, budgetMs: 80 });

  const started = Date.now();
  const rates = await refreshTrackedAssetRates({ currencyCodes: ["USD"], today: TODAY, timezone: TIMEZONE }, deps);
  const elapsed = Date.now() - started;

  assert.deepEqual(rates, [{ currencyCode: "USD", rate: "150.1", effectiveOn: "2026-12-15" }]);
  assert.ok(elapsed < 500, `refresh took ${elapsed}ms with an 80ms budget`);
});

test("a currency with no cached rate and a failed fetch is left out so the total can exclude it", async () => {
  const transport = failingFetch();
  const { deps } = dependencies({ latest: [], fetch: transport });

  const rates = await refreshTrackedAssetRates({ currencyCodes: ["USD"], today: TODAY, timezone: TIMEZONE }, deps);

  assert.deepEqual(rates, []);
});

test("the budget is shared by all currencies, so several slow fetches do not add up", async () => {
  const transport = hangingFetch();
  const codes = ["USD", "EUR", "GBP"];
  const latest = codes.map((code) => ({ ...cachedUsd(), currencyCode: code }));
  const { deps, calls } = dependencies({ latest, fetch: transport, budgetMs: 100 });

  const started = Date.now();
  const rates = await refreshTrackedAssetRates({ currencyCodes: codes, today: TODAY, timezone: TIMEZONE }, deps);
  const elapsed = Date.now() - started;

  assert.equal(rates.length, 3);
  assert.equal(calls.filter(([name]) => name === "claim").length, 3);
  assert.equal(transport.urls.length >= 3, true);
  // Sequential requests would take about 3 x 100ms; a shared budget stays near one budget.
  assert.ok(elapsed < 250, `refresh took ${elapsed}ms for three currencies with a 100ms shared budget`);
});

test("a failed read of cached rates still returns a refreshed rate instead of failing the Dashboard", async () => {
  const transport = answeringFetch(frankfurterBody("153.2"));
  const { deps } = dependencies({ latest: [], fetch: transport });
  deps.readLatestCachedRates = async () => {
    throw new Error("rpc unavailable");
  };

  const rates = await refreshTrackedAssetRates({ currencyCodes: ["USD"], today: TODAY, timezone: TIMEZONE }, deps);

  assert.deepEqual(rates, [{ currencyCode: "USD", rate: "153.2", effectiveOn: TODAY }]);
});

test("a failed claim uses the cached rate and never requests the provider", async () => {
  const transport = answeringFetch(frankfurterBody("153.2"));
  const { deps } = dependencies({ latest: [cachedUsd()], fetch: transport });
  deps.claimDailyRefresh = async () => {
    throw new Error("claim failed");
  };

  const rates = await refreshTrackedAssetRates({ currencyCodes: ["USD"], today: TODAY, timezone: TIMEZONE }, deps);

  assert.deepEqual(rates, [{ currencyCode: "USD", rate: "150.1", effectiveOn: "2026-12-15" }]);
  assert.deepEqual(transport.urls, []);
});

test("a failed cache write does not hide the rate fetched for this render", async () => {
  const transport = answeringFetch(frankfurterBody("153.2"));
  const { deps } = dependencies({ latest: [cachedUsd()], fetch: transport });
  deps.recordObservations = async () => {
    throw new Error("write failed");
  };

  const rates = await refreshTrackedAssetRates({ currencyCodes: ["USD"], today: TODAY, timezone: TIMEZONE }, deps);

  assert.deepEqual(rates, [{ currencyCode: "USD", rate: "153.2", effectiveOn: TODAY }]);
});

test("JPY is never requested and duplicate or malformed codes are ignored", async () => {
  const transport = answeringFetch(frankfurterBody("153.2"));
  const { deps, calls } = dependencies({ latest: [cachedUsd()], fetch: transport });

  const rates = await refreshTrackedAssetRates({ currencyCodes: ["JPY", "usd", "USD", "USD"], today: TODAY, timezone: TIMEZONE }, deps);

  assert.deepEqual(calls.find(([name]) => name === "read"), ["read", ["USD"]]);
  assert.equal(rates.length, 1);
});

test("with the provider refresh disabled, only cached rates are read and no claim or request is made", async () => {
  const transport = answeringFetch(frankfurterBody("153.2"));
  const { deps, calls } = dependencies({ latest: [cachedUsd()], fetch: transport });
  deps.refreshEnabled = false;

  const rates = await refreshTrackedAssetRates({ currencyCodes: ["USD", "EUR"], today: TODAY, timezone: TIMEZONE }, deps);

  assert.deepEqual(rates, [{ currencyCode: "USD", rate: "150.1", effectiveOn: "2026-12-15" }]);
  assert.deepEqual(calls.filter(([name]) => name === "claim"), []);
  assert.deepEqual(transport.urls, []);
});

test("a 503, a 429 or a network error costs exactly one provider request for the currency, then the cached rate", async () => {
  const failures = {
    unavailable: async () => new Response("unavailable", { status: 503 }),
    rateLimited: async () => new Response("slow down", { status: 429, headers: { "Retry-After": "0" } }),
    networkError: async () => {
      throw new TypeError("fetch failed");
    },
  };
  for (const [name, respond] of Object.entries(failures)) {
    let requests = 0;
    const fetch = async (url, init) => {
      requests += 1;
      return respond(url, init);
    };
    const { deps } = dependencies({ latest: [cachedUsd()], fetch: { fetch } });

    const rates = await refreshTrackedAssetRates({ currencyCodes: ["USD"], today: TODAY, timezone: TIMEZONE }, deps);

    assert.deepEqual(rates, [{ currencyCode: "USD", rate: "150.1", effectiveOn: "2026-12-15" }], name);
    assert.equal(requests, 1, `${name} must make exactly one request`);
  }
});
