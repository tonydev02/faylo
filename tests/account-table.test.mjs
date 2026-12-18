import assert from "node:assert/strict";
import test from "node:test";
import { convertTrackedAssets } from "../src/lib/tracked-assets/conversion.ts";
import { buildAccountTableGroups, formatRateDecimal } from "../src/lib/tracked-assets/account-table.ts";

const TODAY = "2026-12-18";
const RATES = [
  { currencyCode: "USD", rate: "150", effectiveOn: TODAY },
  { currencyCode: "VND", rate: "0.0088", effectiveOn: TODAY },
];

const account = (overrides = {}) => ({
  id: "00000000-0000-4000-8000-000000000000",
  name: "Checking",
  accountKind: "bank",
  currencyCode: "JPY",
  balance: "0",
  status: "active",
  includeInAssets: true,
  ...overrides,
});

test("bank and cash groups list their accounts largest first, with group value and share from the same total", () => {
  const view = convertTrackedAssets({
    today: TODAY,
    rates: RATES,
    accounts: [
      account({ id: "usd", name: "Savings", currencyCode: "USD", balance: "100" }),
      account({ id: "jpy", name: "Checking", balance: "425000" }),
      account({ id: "vnd", name: "Wallet", accountKind: "cash", currencyCode: "VND", balance: "4150000" }),
    ],
  });

  const [bank, cash] = buildAccountTableGroups(view);
  assert.deepEqual(
    { kind: bank.kind, accountCount: bank.accountCount, currencies: bank.currencies, jpyValue: bank.jpyValue, sharePercent: bank.sharePercent },
    { kind: "bank", accountCount: 2, currencies: ["JPY", "USD"], jpyValue: "440000", sharePercent: "92.33" },
  );
  assert.deepEqual(bank.rows.map((row) => [row.name, row.jpyValue, row.sharePercent]), [
    ["Checking", "425000", "89.18"],
    ["Savings", "15000", "3.14"],
  ]);
  assert.deepEqual(
    { kind: cash.kind, currencies: cash.currencies, jpyValue: cash.jpyValue, sharePercent: cash.sharePercent },
    { kind: "cash", currencies: ["VND"], jpyValue: "36520", sharePercent: "7.66" },
  );
  assert.equal(cash.rows[0].nativeBalance, "4150000");
  // Group values are sums of the same whole-yen values shown on the total, so they add up to it.
  assert.equal(BigInt(bank.jpyValue) + BigInt(cash.jpyValue), BigInt(view.total.jpyValue));
});

test("a partly converted group sums its converted accounts, as the tracked assets view does, and counts the excluded ones", () => {
  const view = convertTrackedAssets({
    today: TODAY,
    rates: RATES,
    accounts: [
      account({ id: "eur", name: "Euro wallet", accountKind: "cash", currencyCode: "EUR", balance: "100" }),
      account({ id: "vnd", name: "Wallet", accountKind: "cash", currencyCode: "VND", balance: "4150000" }),
    ],
  });

  const [cash] = buildAccountTableGroups(view);
  assert.equal(cash.accountCount, 2);
  assert.equal(cash.excludedCount, 1);
  assert.equal(cash.jpyValue, "36520");
  assert.equal(cash.sharePercent, "100.00");
  assert.deepEqual(cash.currencies, ["EUR", "VND"]);
  assert.deepEqual(cash.rows.map((row) => row.name), ["Wallet", "Euro wallet"]);
  const euro = cash.rows[1];
  assert.equal(euro.status, "rate-missing");
  assert.equal(euro.nativeBalance, "100");
  assert.equal(euro.jpyValue, null);
  assert.equal(euro.sharePercent, null);
});

test("with no converted total, group values and shares stay unavailable", () => {
  const view = convertTrackedAssets({
    today: TODAY,
    rates: [],
    accounts: [account({ id: "usd", name: "Savings", currencyCode: "USD", balance: "100" })],
  });

  const [bank] = buildAccountTableGroups(view);
  assert.equal(view.total.jpyValue, null);
  assert.equal(bank.jpyValue, null);
  assert.equal(bank.sharePercent, null);
  assert.equal(bank.rows[0].status, "rate-missing");
  assert.equal(bank.rows[0].nativeBalance, "100");
});

test("an account with an unavailable balance is listed without a value and after converted accounts", () => {
  const view = convertTrackedAssets({
    today: TODAY,
    rates: RATES,
    accounts: [
      account({ id: "pending", name: "Aardvark", balance: null }),
      account({ id: "jpy", name: "Checking", balance: "425000" }),
    ],
  });

  const [bank] = buildAccountTableGroups(view);
  assert.deepEqual(bank.rows.map((row) => [row.name, row.status]), [
    ["Checking", "converted"],
    ["Aardvark", "balance-unavailable"],
  ]);
  assert.equal(bank.rows[1].nativeBalance, null);
  assert.equal(bank.rows[1].jpyValue, null);
  assert.equal(bank.excludedCount, 1);
  assert.equal(bank.jpyValue, "425000");
});

test("a kind with no included accounts produces no group", () => {
  const view = convertTrackedAssets({
    today: TODAY,
    rates: RATES,
    accounts: [account({ id: "jpy", name: "Checking", balance: "425000" })],
  });

  const groups = buildAccountTableGroups(view);
  assert.deepEqual(groups.map((group) => group.kind), ["bank"]);
});

test("rate strings drop trailing zeros but keep whole numbers and small rates intact", () => {
  assert.equal(formatRateDecimal("150"), "150");
  assert.equal(formatRateDecimal("150.00"), "150");
  assert.equal(formatRateDecimal("1.50"), "1.5");
  assert.equal(formatRateDecimal("0.0088"), "0.0088");
  assert.equal(formatRateDecimal("100.10"), "100.1");
});
