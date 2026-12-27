import assert from "node:assert/strict";
import test from "node:test";
import { amountInputRule } from "../src/lib/accounts/currency-input.ts";
import { orderCurrencyCodes, supportedCurrencies } from "../src/lib/accounts/money.ts";

// #137: the currency list order is JPY, VND, USD, then alphabetical.
test("the currency list puts JPY, VND and USD first, then the rest alphabetically", () => {
  assert.deepEqual(
    orderCurrencyCodes(["EUR", "USD", "GBP", "JPY", "AUD", "VND"]),
    ["JPY", "VND", "USD", "AUD", "EUR", "GBP"],
  );
});

test("a primary currency that is not in the list is skipped, and duplicates are dropped", () => {
  assert.deepEqual(orderCurrencyCodes(["CAD", "USD", "CAD"]), ["USD", "CAD"]);
  assert.deepEqual(orderCurrencyCodes([]), []);
});

test("the supported currency list starts JPY, VND, USD and then sorts the rest", () => {
  const codes = supportedCurrencies().map(({ code }) => code);
  assert.deepEqual(codes.slice(0, 3), ["JPY", "VND", "USD"]);
  const rest = codes.slice(3);
  assert.ok(rest.length > 0);
  assert.deepEqual(rest, [...rest].sort((left, right) => left.localeCompare(right)));
});

// #137: the input follows the account currency. USD is a decimal currency, JPY a whole-unit one.
test("a decimal currency (USD) takes two decimals, a $ prefix and a decimal keyboard", () => {
  assert.deepEqual(amountInputRule("USD"), {
    code: "USD",
    fractionDigits: 2,
    prefix: "$",
    inputMode: "decimal",
    label: "Opening balance (USD)",
    help: "USD allows up to 2 decimal places.",
  });
});

test("a non-decimal currency (JPY) takes whole units, a ¥ prefix and a numeric keyboard", () => {
  assert.deepEqual(amountInputRule("JPY"), {
    code: "JPY",
    fractionDigits: 0,
    prefix: "¥",
    inputMode: "numeric",
    label: "Opening balance (JPY)",
    help: "JPY uses whole units, with no decimal places.",
  });
});

test("VND is a whole-unit currency too, and an unknown code has no input rule", () => {
  assert.equal(amountInputRule("VND")?.fractionDigits, 0);
  assert.equal(amountInputRule("VND")?.prefix, "₫");
  assert.equal(amountInputRule("XYZ"), null);
  assert.equal(amountInputRule("usd"), null);
});
