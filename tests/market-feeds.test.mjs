import assert from "node:assert/strict";
import test from "node:test";
import { bitcoinJpyFeed, bitcoinUsdFeed, exchangeRateFeed, fundPriceFeed, readFeed } from "../src/lib/market/feeds.ts";

const NOW = Date.parse("2026-12-29T10:41:46Z");

const rate = (over = {}) => JSON.stringify([{ date: "2026-12-29", base: "JPY", quote: "VND", rate: 159.95, ...over }]);
const ticker = (over = {}, success = 1) => JSON.stringify({ success, data: { sell: "7885109", buy: "7885108", open: "7842544", high: "8019496", low: "7828414", last: "7886095", vol: "140.5216", timestamp: NOW - 2_000, ...over } });
const spot = (over = {}) => JSON.stringify({ data: { amount: "48383.25", base: "BTC", currency: "USD", ...over } });
const fund = (over = {}, status = 200) => JSON.stringify({ result: { status }, datasets: [{ association_fund_cd: "0331418A", base_date: "20261229", fund_name: "x", nav: 37362, cmp_prev_day: "136", percentage_change: "0.37", ...over }] });

test("the exchange rate is read as an exact decimal string with its date", () => {
  assert.deepEqual(exchangeRateFeed.parse(rate(), NOW), { rate: "159.95", effectiveOn: "2026-12-29" });
  assert.equal(exchangeRateFeed.parse(rate().replace("159.95", "159.12345678901234567"), NOW).rate, "159.12345678901234567");
});

test("a wrong, missing or out-of-range exchange rate is refused", () => {
  for (const text of ["", "null", "{}", "[]", "not json", rate({ base: "USD" }), rate({ quote: "JPY" }), rate({ rate: 0 }), rate({ rate: -159.95 }), rate({ rate: null }), rate({ rate: 0.006 }), rate({ rate: 1_000_000 }), rate({ date: "2026-02-30" }), rate({ date: "2027-01-15" }), rate({ date: null }), JSON.stringify([...JSON.parse(rate()), ...JSON.parse(rate())])]) {
    assert.equal(exchangeRateFeed.parse(text, NOW), null, text);
  }
});

test("the Bitcoin yen price is read with the price 24 hours ago and its own time", () => {
  assert.deepEqual(bitcoinJpyFeed.parse(ticker(), NOW), { last: "7886095", open: "7842544", at: NOW - 2_000 });
});

test("a wrong, missing or out-of-range Bitcoin yen price is refused", () => {
  for (const text of ["", "null", "[]", "not json", ticker({}, 0), ticker({ last: "0" }), ticker({ last: null }), ticker({ last: 7886095 }), ticker({ last: "abc" }), ticker({ last: "-7886095" }), ticker({ last: "12" }), ticker({ open: "0" }), ticker({ open: undefined }), ticker({ timestamp: null }), ticker({ timestamp: "x" }), ticker({ timestamp: NOW + 10 * 60_000 })]) {
    assert.equal(bitcoinJpyFeed.parse(text, NOW), null, text);
  }
});

test("the Bitcoin dollar price keeps its decimals and takes the time of the answer", () => {
  assert.deepEqual(bitcoinUsdFeed.parse(spot(), NOW), { price: "48383.25", at: NOW });
});

test("a wrong, missing or out-of-range Bitcoin dollar price is refused", () => {
  for (const text of ["", "null", "{}", "not json", spot({ amount: "0" }), spot({ amount: "" }), spot({ amount: 48383.25 }), spot({ amount: "1e5" }), spot({ amount: "-1" }), spot({ amount: "3" }), spot({ base: "ETH" }), spot({ currency: "EUR" })]) {
    assert.equal(bitcoinUsdFeed.parse(text, NOW), null, text);
  }
});

test("the fund price is read with its business date and its change", () => {
  assert.deepEqual(fundPriceFeed.parse(fund(), NOW), { price: "37362", change: "136", changePercent: "0.37", baseOn: "2026-12-29" });
  assert.deepEqual(fundPriceFeed.parse(fund({ cmp_prev_day: "-314", percentage_change: "-0.8" }), NOW), { price: "37362", change: "-314", changePercent: "-0.80", baseOn: "2026-12-29" });
  assert.deepEqual(fundPriceFeed.parse(fund({ cmp_prev_day: "0", percentage_change: "0" }), NOW), { price: "37362", change: "0", changePercent: "0.00", baseOn: "2026-12-29" });
});

test("a wrong, missing or out-of-range fund price is refused", () => {
  for (const text of ["", "null", "{}", "not json", JSON.stringify({ result: { status: 200 }, datasets: [] }), fund({}, 404), fund({ association_fund_cd: "00000000" }), fund({ nav: 0 }), fund({ nav: null }), fund({ nav: "37362" }), fund({ nav: 37362.5 }), fund({ nav: -1 }), fund({ base_date: "20261332" }), fund({ base_date: "20270115" }), fund({ base_date: null }), fund({ cmp_prev_day: null }), fund({ cmp_prev_day: "" }), fund({ cmp_prev_day: "99999" }), fund({ percentage_change: null }), fund({ percentage_change: "abc" }), fund({ percentage_change: "-0.37" })]) {
    assert.equal(fundPriceFeed.parse(text, NOW), null, text);
  }
});

test("a feed is asked once, with no cache and a time limit", async () => {
  const calls = [];
  const result = await readFeed(bitcoinUsdFeed, { now: () => NOW, fetcher: async (url, init) => { calls.push({ url, init }); return new Response(spot()); } });
  assert.deepEqual(result, { ok: true, value: { price: "48383.25", at: NOW } });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://api.coinbase.com/v2/prices/BTC-USD/spot");
  assert.equal(calls[0].init.cache, "no-store");
  assert.ok(calls[0].init.signal instanceof AbortSignal);
});

test("each kind of failure is named and never throws", async () => {
  const read = (fetcher, timeoutMs) => readFeed(bitcoinUsdFeed, { now: () => NOW, fetcher, timeoutMs });
  assert.deepEqual(await read(async () => new Response("busy", { status: 503 })), { ok: false, reason: "http" });
  assert.deepEqual(await read(async () => { throw new TypeError("fetch failed"); }), { ok: false, reason: "network" });
  assert.deepEqual(await read(async () => new Response("<html>")), { ok: false, reason: "invalid" });
  assert.deepEqual(await read(async () => new Response(spot({ note: "x".repeat(300_000) }))), { ok: false, reason: "invalid" });
  // A server that never answers: only the time limit ends the wait.
  const silent = (_url, init) => new Promise((_resolve, reject) => { init.signal.addEventListener("abort", () => reject(init.signal.reason), { once: true }); });
  const keepAlive = setInterval(() => {}, 1_000);
  try {
    assert.deepEqual(await read(silent, 20), { ok: false, reason: "timeout" });
  } finally {
    clearInterval(keepAlive);
  }
});
