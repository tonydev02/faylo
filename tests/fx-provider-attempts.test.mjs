import assert from "node:assert/strict";
import test from "node:test";
import { lookupFrankfurterRate } from "../src/lib/transactions/fx-provider.ts";

// Each test counts the requests the provider actually makes.
function countingFetch(respond) {
  const calls = { count: 0 };
  const fetcher = async (url, init) => {
    calls.count += 1;
    return respond(url, init);
  };
  return { fetcher, calls };
}

const body = JSON.stringify([{ date: "2026-12-18", base: "USD", quote: "JPY", rate: "153.2", providers: [{ key: "ECB" }] }]);
const noSleep = async () => {};

test("with one attempt, a 503 makes exactly one request and is unresolved", async () => {
  const { fetcher, calls } = countingFetch(async () => new Response("unavailable", { status: 503 }));
  const result = await lookupFrankfurterRate("USD", "2026-12-18", { fetcher, maxAttempts: 1, sleep: noSleep });
  assert.equal(result.kind, "unresolved");
  assert.equal(calls.count, 1);
});

test("with one attempt, a 429 makes exactly one request even with Retry-After", async () => {
  const { fetcher, calls } = countingFetch(async () => new Response("slow down", { status: 429, headers: { "Retry-After": "0" } }));
  const result = await lookupFrankfurterRate("USD", "2026-12-18", { fetcher, maxAttempts: 1, sleep: noSleep });
  assert.equal(result.kind, "unresolved");
  assert.equal(calls.count, 1);
});

test("with one attempt, a network error makes exactly one request", async () => {
  const { fetcher, calls } = countingFetch(async () => {
    throw new TypeError("fetch failed");
  });
  const result = await lookupFrankfurterRate("USD", "2026-12-18", { fetcher, maxAttempts: 1, sleep: noSleep });
  assert.equal(result.kind, "unresolved");
  assert.equal(calls.count, 1);
});

test("with one attempt, a successful response still resolves from one request", async () => {
  const { fetcher, calls } = countingFetch(async () => new Response(body, { status: 200 }));
  const result = await lookupFrankfurterRate("USD", "2026-12-18", { fetcher, maxAttempts: 1, sleep: noSleep });
  assert.equal(result.kind, "found");
  assert.equal(calls.count, 1);
});

test("the transaction path keeps its single retry after a transient failure", async () => {
  const { fetcher, calls } = countingFetch(async () => new Response("unavailable", { status: 503 }));
  const result = await lookupFrankfurterRate("USD", "2026-12-18", { fetcher, sleep: noSleep, random: () => 0 });
  assert.equal(result.kind, "unresolved");
  assert.equal(calls.count, 2);
});
