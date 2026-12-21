import assert from "node:assert/strict";
import test from "node:test";
import { gainPresentation } from "../src/lib/investments/gain-presentation.ts";

// Issue #109: gain text. The sign is always in the text (+ or U+2212), never carried by colour alone.

test("a JPY gain shows the signed yen amount and the signed percentage", () => {
  assert.deepEqual(gainPresentation({ currencyCode: "JPY", amount: "200000", percent: "25.00", jpyAmount: "200000" }), {
    text: "+¥200,000 · +25.00%",
    tone: "gain",
  });
});

test("a JPY loss uses the Unicode minus sign and the loss tone", () => {
  assert.deepEqual(gainPresentation({ currencyCode: "JPY", amount: "-42600", percent: "3.94", jpyAmount: "-42600" }), {
    text: "−¥42,600 · −3.94%",
    tone: "loss",
  });
});

test("a gain of -1 yen on a large cost keeps its sign on a 0.00% percentage", () => {
  assert.deepEqual(gainPresentation({ currencyCode: "JPY", amount: "-1", percent: "0.00", jpyAmount: "-1" }), {
    text: "−¥1 · −0.00%",
    tone: "loss",
  });
});

test("a zero gain shows no sign, and a neutral tone", () => {
  assert.deepEqual(gainPresentation({ currencyCode: "JPY", amount: "0", percent: "0.00", jpyAmount: "0" }), {
    text: "¥0 · 0.00%",
    tone: "flat",
  });
});

test("a foreign gain shows native amount and percent, then the JPY reference", () => {
  assert.deepEqual(gainPresentation({ currencyCode: "USD", amount: "200.00", percent: "20.00", jpyAmount: "30284" }), {
    text: "+$200.00 · +20.00% · ≈ +¥30,284",
    tone: "gain",
  });
});

test("a foreign loss shows the minus sign on the native amount, the percentage and the JPY reference", () => {
  assert.deepEqual(gainPresentation({ currencyCode: "USD", amount: "-5.00", percent: "5.00", jpyAmount: "-757" }), {
    text: "−$5.00 · −5.00% · ≈ −¥757",
    tone: "loss",
  });
});

test("a foreign gain with no rate shows only its native amount and percentage", () => {
  assert.deepEqual(gainPresentation({ currencyCode: "USD", amount: "200.00", percent: "20.00", jpyAmount: null }), {
    text: "+$200.00 · +20.00%",
    tone: "gain",
  });
});
