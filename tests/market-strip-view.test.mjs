import assert from "node:assert/strict";
import test from "node:test";
import { marketStripView } from "../src/lib/market/strip-view.ts";

const NOW = Date.parse("2026-12-29T10:41:46Z");
const PRICES = {
  exchangeRate: { rate: "159.95", effectiveOn: "2026-12-29" },
  bitcoinJpy: { last: "7886095", open: "7842544", at: NOW },
  bitcoinUsd: { price: "48383.25", at: NOW },
  fund: { price: "37362", change: "136", changePercent: "0.37", baseOn: "2026-12-29" },
};
const OPTIONS = { today: "2026-12-29", timezone: "Asia/Tokyo", now: NOW };
const view = (over = {}, options = {}) => marketStripView({ ...PRICES, ...over }, { ...OPTIONS, ...options });
const cell = (result, key) => result.cells.find((entry) => entry.key === key);

test("a normal day reads as in the mockup", () => {
  assert.deepEqual(view(), {
    kind: "cells",
    cells: [
      { key: "exchange-rate", label: "1 JPY in VND", meta: ["Frankfurter", "Dec 29"], stale: null, price: { text: "159.95 VND", change: null }, missing: "Rate unavailable", detail: "¥10,000 = ₫1,599,500" },
      { key: "bitcoin", label: "Bitcoin", meta: ["bitbank", "19:41", "24h"], stale: null, price: { text: "¥7,886,095", change: { direction: "up", text: "+0.55%", spoken: "up 0.55% in 24 hours" } }, missing: "JPY price unavailable", detail: "$48,383 · Coinbase" },
      { key: "fund", label: "eMAXIS Slim All Country", meta: ["MUFG AM", "Dec 29", "1 day"], stale: null, price: { text: "¥37,362", change: { direction: "up", text: "+0.37%", spoken: "up 0.37% in 1 day" } }, missing: "Price unavailable", detail: "+¥136" },
    ],
  });
});

test("falling prices carry a minus sign and are spoken as down", () => {
  const result = view({ bitcoinJpy: { last: "7704210", open: "7886400", at: NOW }, fund: { price: "37048", change: "-314", changePercent: "-0.84", baseOn: "2026-12-29" } });
  assert.deepEqual(cell(result, "bitcoin").price.change, { direction: "down", text: "−2.31%", spoken: "down 2.31% in 24 hours" });
  assert.deepEqual(cell(result, "fund").price.change, { direction: "down", text: "−0.84%", spoken: "down 0.84% in 1 day" });
  assert.equal(cell(result, "fund").detail, "−¥314");
});

test("no change has no sign and no direction", () => {
  const result = view({ bitcoinJpy: { last: "7842500", open: "7842544", at: NOW }, fund: { price: "37362", change: "0", changePercent: "0.00", baseOn: "2026-12-29" } });
  assert.deepEqual(cell(result, "bitcoin").price.change, { direction: "none", text: "0.00%", spoken: "no change in 24 hours" });
  assert.deepEqual(cell(result, "fund").price.change, { direction: "none", text: "0.00%", spoken: "no change in 1 day" });
  assert.equal(cell(result, "fund").detail, "¥0");
});

test("the 24-hour change is cut to two decimals, never rounded up", () => {
  assert.equal(cell(view({ bitcoinJpy: { last: "1009999", open: "1000000", at: NOW } }), "bitcoin").price.change.text, "+0.99%");
});

test("each missing source empties only its own place", () => {
  const rate = view({ exchangeRate: null });
  assert.deepEqual({ ...cell(rate, "exchange-rate") }, { key: "exchange-rate", label: "1 JPY in VND", meta: ["Frankfurter"], stale: null, price: null, missing: "Rate unavailable", detail: null });
  const jpy = view({ bitcoinJpy: null });
  assert.equal(cell(jpy, "bitcoin").price, null);
  assert.deepEqual(cell(jpy, "bitcoin").meta, ["bitbank"]);
  assert.equal(cell(jpy, "bitcoin").detail, "$48,383 · Coinbase");
  const usd = view({ bitcoinUsd: null });
  assert.equal(cell(usd, "bitcoin").price.text, "¥7,886,095");
  assert.equal(cell(usd, "bitcoin").detail, "USD price unavailable");
  const fund = view({ fund: null });
  assert.deepEqual({ ...cell(fund, "fund") }, { key: "fund", label: "eMAXIS Slim All Country", meta: ["MUFG AM"], stale: null, price: null, missing: "Price unavailable", detail: null });
});

test("with nothing to show the strip is one line", () => {
  assert.deepEqual(view({ exchangeRate: null, bitcoinJpy: null, bitcoinUsd: null, fund: null }), { kind: "unavailable" });
});

test("a rate or fund price is stale after more than 7 days", () => {
  const seven = view({ exchangeRate: { rate: "161.3", effectiveOn: "2026-12-22" }, fund: { ...PRICES.fund, baseOn: "2026-12-22" } });
  assert.equal(cell(seven, "exchange-rate").stale, null);
  assert.equal(cell(seven, "fund").stale, null);
  const eight = view({ exchangeRate: { rate: "161.3", effectiveOn: "2026-12-21" }, fund: { ...PRICES.fund, baseOn: "2026-12-21" } });
  assert.equal(cell(eight, "exchange-rate").stale, "Stale rate");
  assert.equal(cell(eight, "exchange-rate").price.text, "161.30 VND");
  assert.equal(cell(eight, "fund").stale, "Stale price");
});

test("a Bitcoin price older than 15 minutes is unavailable", () => {
  const at = (age) => ({ bitcoinJpy: { ...PRICES.bitcoinJpy, at: NOW - age }, bitcoinUsd: { ...PRICES.bitcoinUsd, at: NOW - age } });
  const fresh = cell(view(at(15 * 60_000)), "bitcoin");
  assert.equal(fresh.price.text, "¥7,886,095");
  const old = cell(view(at(15 * 60_000 + 1)), "bitcoin");
  assert.equal(old.price, null);
  assert.equal(old.detail, "USD price unavailable");
});

test("the Bitcoin time follows the owner's timezone", () => {
  assert.deepEqual(cell(view({}, { timezone: "Asia/Ho_Chi_Minh" }), "bitcoin").meta, ["bitbank", "17:41", "24h"]);
  assert.deepEqual(cell(view({}, { timezone: "not a zone" }), "bitcoin").meta, ["bitbank", "19:41", "24h"]);
  assert.deepEqual(cell(view({ bitcoinJpy: { ...PRICES.bitcoinJpy, at: Date.parse("2026-12-29T15:05:00Z") } }, { now: Date.parse("2026-12-29T15:05:00Z") }), "bitcoin").meta, ["bitbank", "00:05", "24h"]);
});

test("long numbers are grouped and never shortened", () => {
  const result = view({ exchangeRate: { rate: "1159.95", effectiveOn: "2026-12-29" }, bitcoinJpy: { last: "128450000", open: "146884000", at: NOW }, bitcoinUsd: { price: "1048383.49", at: NOW } });
  assert.equal(cell(result, "exchange-rate").price.text, "1,159.95 VND");
  assert.equal(cell(result, "exchange-rate").detail, "¥10,000 = ₫11,599,500");
  assert.equal(cell(result, "bitcoin").price.text, "¥128,450,000");
  assert.equal(cell(result, "bitcoin").detail, "$1,048,383 · Coinbase");
});
