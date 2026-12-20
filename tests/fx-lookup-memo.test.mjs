import assert from "node:assert/strict";
import test from "node:test";
import { LookupMemo, lookupWithMemo } from "../src/lib/transactions/fx-lookup-memo.ts";

const TTL_MS = 10 * 60 * 1000;
const found = {
  kind: "found",
  selected: { rate: "151.25", effectiveOn: "2026-12-17", providers: ["ECB"] },
  fetchedAt: "2026-12-19T00:41:00.000Z",
  observations: [],
  requestedFrom: "2026-12-11",
  requestedThrough: "2026-12-18",
};
const unavailable = { kind: "unavailable", fetchedAt: "2026-12-19T00:41:00.000Z", observations: [], requestedFrom: "2026-12-11", requestedThrough: "2026-12-18" };
const failed = { kind: "unresolved", reason: "frankfurter_request_failed" };

// An injected clock and fetcher: every provider call is counted, and the time moves only when the test moves it.
function harness(result = found, { maxEntries = 500 } = {}) {
  let now = 1_000_000;
  const memo = new LookupMemo({ ttlMs: TTL_MS, maxEntries, now: () => now });
  const calls = { provider: 0 };
  let next = result;
  const fetch = async () => {
    calls.provider += 1;
    return next;
  };
  return {
    memo,
    calls,
    fetch,
    advance: (ms) => { now += ms; },
    respondWith: (value) => { next = value; },
    lookup: (key, fresh = false) => lookupWithMemo({ memo, key, fresh, fetch }),
  };
}

test("a second open within the TTL reuses the stored lookup and makes no provider call", async () => {
  const h = harness();
  assert.deepEqual(await h.lookup("CHF:2026-12-18"), found);
  h.advance(TTL_MS - 1);
  assert.deepEqual(await h.lookup("CHF:2026-12-18"), found);
  assert.equal(h.calls.provider, 1);
});

test("an open after the TTL calls the provider again", async () => {
  const h = harness();
  await h.lookup("CHF:2026-12-18");
  h.advance(TTL_MS);
  await h.lookup("CHF:2026-12-18");
  assert.equal(h.calls.provider, 2, "at exactly the TTL the stored entry has expired");
});

test("unavailable results are stored like found results", async () => {
  const h = harness(unavailable);
  await h.lookup("PLN:2026-12-18");
  await h.lookup("PLN:2026-12-18");
  assert.equal(h.calls.provider, 1);
});

test("a failed lookup is never stored, so the next open asks the provider again", async () => {
  const h = harness(failed);
  assert.deepEqual(await h.lookup("CHF:2026-12-18"), failed);
  assert.deepEqual(await h.lookup("CHF:2026-12-18"), failed);
  assert.equal(h.calls.provider, 2);
  assert.equal(h.memo.size, 0);
});

test("a fresh lookup bypasses a stored entry and replaces it", async () => {
  const h = harness();
  await h.lookup("CHF:2026-12-18");
  h.respondWith({ ...found, selected: { rate: "151.30", effectiveOn: "2026-12-17", providers: ["ECB"] } });
  const fresh = await h.lookup("CHF:2026-12-18", true);
  assert.equal(fresh.selected.rate, "151.30");
  assert.equal(h.calls.provider, 2, "fresh must reach the provider even with a stored entry");
  assert.equal(h.memo.get("CHF:2026-12-18").selected.rate, "151.30", "the fresh result is the one stored");
});

test("the confirm re-check always calls the provider, and a deleted key is looked up again", async () => {
  const h = harness();
  await h.lookup("SGD:2026-12-18");
  await h.lookup("SGD:2026-12-18", true);
  assert.equal(h.calls.provider, 2);
  h.memo.delete("SGD:2026-12-18");
  await h.lookup("SGD:2026-12-18");
  assert.equal(h.calls.provider, 3, "after a successful confirm the key is removed, so the next open is not served from memory");
});

test("the memo is capped: the oldest entry is evicted first", async () => {
  const h = harness(found, { maxEntries: 2 });
  await h.lookup("A:2026-12-18");
  h.advance(1);
  await h.lookup("B:2026-12-18");
  h.advance(1);
  await h.lookup("C:2026-12-18");
  assert.equal(h.memo.size, 2);
  assert.equal(h.memo.get("A:2026-12-18"), null, "the oldest entry is evicted");
  assert.ok(h.memo.get("B:2026-12-18"));
  assert.ok(h.memo.get("C:2026-12-18"));
});
