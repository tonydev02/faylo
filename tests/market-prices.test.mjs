import assert from "node:assert/strict";
import test from "node:test";
import { readMarketPrices } from "../src/lib/market/prices.ts";

const START = Date.parse("2026-12-29T10:41:46Z");
const MINUTE = 60_000;

// Stand-in answers by host. No test here reaches a real service.
function standIn(clock) {
  const calls = { frankfurter: 0, bitbank: 0, coinbase: 0, fund: 0 };
  const down = new Set();
  const fetcher = async (url) => {
    const host = new URL(url).hostname;
    const name = { "api.frankfurter.dev": "frankfurter", "public.bitbank.cc": "bitbank", "api.coinbase.com": "coinbase", "developer.am.mufg.jp": "fund" }[host];
    calls[name] += 1;
    if (down.has(name)) return new Response("down", { status: 503 });
    if (name === "frankfurter") return new Response(JSON.stringify([{ date: "2026-12-29", base: "JPY", quote: "VND", rate: 159.95 }]));
    if (name === "bitbank") return new Response(JSON.stringify({ success: 1, data: { last: "7886095", open: "7842544", timestamp: clock.now } }));
    if (name === "coinbase") return new Response(JSON.stringify({ data: { amount: "48383.25", base: "BTC", currency: "USD" } }));
    return new Response(JSON.stringify({ result: { status: 200 }, datasets: [{ association_fund_cd: "0331418A", base_date: "20261229", nav: 37362, cmp_prev_day: "136", percentage_change: "0.37" }] }));
  };
  return { calls, down, fetcher };
}

function setup() {
  const clock = { now: START };
  const source = standIn(clock);
  const cache = new Map();
  const logged = [];
  const read = () => readMarketPrices({ fetcher: source.fetcher, now: () => clock.now, cache, log: (feed, reason) => logged.push(`${feed} ${reason}`) });
  return { clock, ...source, cache, logged, read };
}

test("all four prices come from one round of requests", async () => {
  const { calls, logged, read } = setup();
  const prices = await read();
  assert.equal(prices.exchangeRate.rate, "159.95");
  assert.equal(prices.bitcoinJpy.last, "7886095");
  assert.equal(prices.bitcoinUsd.price, "48383.25");
  assert.equal(prices.fund.price, "37362");
  assert.deepEqual(calls, { frankfurter: 1, bitbank: 1, coinbase: 1, fund: 1 });
  assert.deepEqual(logged, []);
});

test("one failing source leaves the other three, and only its name and the failure are logged", async () => {
  for (const [name, key, line] of [["frankfurter", "exchangeRate", "frankfurter http"], ["bitbank", "bitcoinJpy", "bitbank http"], ["coinbase", "bitcoinUsd", "coinbase http"], ["fund", "fund", "mufg http"]]) {
    const { down, logged, read } = setup();
    down.add(name);
    const prices = await read();
    for (const [other, value] of Object.entries(prices)) assert.equal(value === null, other === key, `${name} down: ${other}`);
    assert.deepEqual(logged, [line]);
  }
});

test("Bitcoin is reused for one minute, the rate and the fund price for one hour", async () => {
  const { clock, calls, read } = setup();
  await read();
  clock.now = START + MINUTE - 1;
  await read();
  assert.deepEqual(calls, { frankfurter: 1, bitbank: 1, coinbase: 1, fund: 1 });
  clock.now = START + MINUTE;
  await read();
  assert.deepEqual(calls, { frankfurter: 1, bitbank: 2, coinbase: 2, fund: 1 });
  clock.now = START + 60 * MINUTE;
  await read();
  assert.deepEqual(calls, { frankfurter: 2, bitbank: 3, coinbase: 3, fund: 2 });
});

test("when a refresh fails, the last good price is kept with its own time", async () => {
  const { clock, down, read } = setup();
  await read();
  for (const name of ["frankfurter", "bitbank", "coinbase", "fund"]) down.add(name);
  clock.now = START + 61 * MINUTE;
  const prices = await read();
  assert.equal(prices.bitcoinJpy.at, START);
  assert.equal(prices.bitcoinUsd.at, START);
  assert.equal(prices.exchangeRate.effectiveOn, "2026-12-29");
  assert.equal(prices.fund.baseOn, "2026-12-29");
});

test("a failure is not kept: the next opening asks again", async () => {
  const { calls, down, read } = setup();
  down.add("coinbase");
  assert.equal((await read()).bitcoinUsd, null);
  down.delete("coinbase");
  assert.equal((await read()).bitcoinUsd.price, "48383.25");
  assert.equal(calls.coinbase, 2);
});
