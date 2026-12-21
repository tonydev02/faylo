import assert from "node:assert/strict";
import test from "node:test";
import { allocationBarWidths, convertTrackedAssets } from "../src/lib/tracked-assets/conversion.ts";

const TODAY = "2026-12-18";

const bank = (overrides = {}) => ({
  id: "11111111-1111-4111-8111-111111111111",
  name: "Checking",
  accountKind: "bank",
  currencyCode: "JPY",
  balance: "0",
  status: "active",
  includeInAssets: true,
  ...overrides,
});

test("each bank or cash account converts at its currency's latest rate and the total sums whole-yen values", () => {
  const view = convertTrackedAssets({
    today: TODAY,
    rates: [{ currencyCode: "VND", rate: "0.0088", effectiveOn: "2026-12-18" }],
    accounts: [
      bank({ id: "a", name: "Checking", balance: "425000" }),
      bank({ id: "b", name: "Wallet", accountKind: "cash", currencyCode: "VND", balance: "4150000" }),
    ],
  });

  assert.equal(view.accounts.find((account) => account.id === "a").jpyValue, "425000");
  assert.equal(view.accounts.find((account) => account.id === "b").jpyValue, "36520");
  assert.equal(view.total.jpyValue, "461520");
  assert.equal(view.isPartial, false);
});

const usd = (overrides = {}) => bank({ id: "u", name: "Brokerage cash", currencyCode: "USD", balance: "100", ...overrides });
const RATES = [
  { currencyCode: "USD", rate: "150", effectiveOn: TODAY },
  { currencyCode: "VND", rate: "0.0088", effectiveOn: TODAY },
];

test("account JPY values round once to whole yen, ties away from zero, and the total sums the rounded values", () => {
  const view = convertTrackedAssets({
    today: TODAY,
    rates: [{ currencyCode: "USD", rate: "1.5", effectiveOn: TODAY }],
    accounts: [
      usd({ id: "half", balance: "1.00" }),
      usd({ id: "tie", balance: "1.00" }),
      usd({ id: "neg", balance: "-1.00" }),
    ],
  });
  // 1.00 * 1.5 = 1.5 -> 2 (ties away); -1.00 * 1.5 = -1.5 -> -2
  assert.deepEqual(view.accounts.map((account) => account.jpyValue), ["2", "2", "-2"]);
  assert.equal(view.total.jpyValue, "2");
});

test("a currency with no rate is excluded, its amount is stated, and the account shows no JPY value or share", () => {
  const view = convertTrackedAssets({
    today: TODAY,
    rates: [{ currencyCode: "USD", rate: "150", effectiveOn: TODAY }],
    accounts: [
      bank({ id: "jp", name: "Checking", balance: "425000" }),
      bank({ id: "vn1", name: "VND wallet", currencyCode: "VND", balance: "4150000" }),
      bank({ id: "vn2", name: "VND savings", currencyCode: "VND", balance: "1000000" }),
    ],
  });

  assert.equal(view.total.jpyValue, "425000");
  assert.equal(view.isPartial, true);
  assert.deepEqual(view.exclusions, [{ currencyCode: "VND", nativeAmount: "5150000", accountCount: 2 }]);
  const missing = view.accounts.find((account) => account.id === "vn1");
  assert.equal(missing.status, "rate-missing");
  assert.equal(missing.nativeBalance, "4150000");
  assert.equal(missing.jpyValue, null);
  assert.equal(missing.sharePercent, null);
  assert.deepEqual(view.allocation, [{ kind: "account", id: "jp", name: "Checking", jpyValue: "425000", sharePercent: "100.00" }]);
});

test("shares are computed over the converted total only, so a missing-rate account does not dilute them", () => {
  const view = convertTrackedAssets({
    today: TODAY,
    rates: [{ currencyCode: "USD", rate: "150", effectiveOn: TODAY }],
    accounts: [
      bank({ id: "jp", name: "Checking", balance: "300000" }),
      usd({ id: "us", name: "Dollar cash", balance: "1000" }),
      bank({ id: "vn", name: "VND", currencyCode: "VND", balance: "9999999" }),
    ],
  });
  assert.equal(view.total.jpyValue, "450000");
  assert.equal(view.accounts.find((account) => account.id === "jp").sharePercent, "66.66", "300000 of 450000 is 66.666%, truncated");
  assert.equal(view.accounts.find((account) => account.id === "us").sharePercent, "33.33");
});

test("a rate exactly seven days old is fresh, eight days old is stale but still used", () => {
  const view = convertTrackedAssets({
    today: TODAY,
    rates: [
      { currencyCode: "USD", rate: "150", effectiveOn: "2026-12-11" },
      { currencyCode: "VND", rate: "0.0088", effectiveOn: "2026-12-10" },
    ],
    accounts: [
      usd({ id: "us", balance: "100" }),
      bank({ id: "vn", name: "VND", currencyCode: "VND", balance: "1000000" }),
    ],
  });
  const us = view.accounts.find((account) => account.id === "us");
  const vn = view.accounts.find((account) => account.id === "vn");
  assert.equal(us.rate.stale, false);
  assert.equal(us.jpyValue, "15000");
  assert.equal(vn.rate.stale, true);
  assert.equal(vn.jpyValue, "8800");
  assert.equal(view.total.jpyValue, "23800");
  assert.equal(view.isPartial, false);
});

test("archived accounts and accounts not marked for inclusion stay out of the total; an investment without a value is listed but left out (#108)", () => {
  const view = convertTrackedAssets({
    today: TODAY,
    rates: RATES,
    accounts: [
      bank({ id: "in", balance: "1000" }),
      bank({ id: "inv", accountKind: "investment", balance: null }),
      bank({ id: "old", status: "archived", balance: "999999" }),
      bank({ id: "excl", includeInAssets: false, balance: "999999" }),
    ],
  });
  assert.equal(view.total.jpyValue, "1000");
  assert.deepEqual(view.accounts.map((account) => account.id), ["in", "inv"]);
  assert.equal(view.accounts.find((account) => account.id === "inv").status, "no-value");
});

test("a missing balance is excluded with a count rather than shown as zero", () => {
  const view = convertTrackedAssets({
    today: TODAY,
    rates: RATES,
    accounts: [bank({ id: "a", balance: "500" }), bank({ id: "b", balance: null })],
  });
  assert.equal(view.total.jpyValue, "500");
  assert.equal(view.unavailableBalanceCount, 1);
  assert.equal(view.accounts.find((account) => account.id === "b").jpyValue, null);
  assert.equal(view.isPartial, false);
});

test("allocation shows the top three accounts by JPY value and folds the rest into Other", () => {
  const view = convertTrackedAssets({
    today: TODAY,
    rates: RATES,
    accounts: [
      bank({ id: "d", name: "Delta", balance: "100" }),
      bank({ id: "a", name: "Alpha", balance: "400" }),
      bank({ id: "c", name: "Charlie", accountKind: "cash", balance: "300" }),
      bank({ id: "b", name: "Bravo", balance: "200" }),
      bank({ id: "e", name: "Echo", balance: "0" }),
    ],
  });
  assert.equal(view.total.jpyValue, "1000");
  assert.deepEqual(view.allocation, [
    { kind: "account", id: "a", name: "Alpha", jpyValue: "400", sharePercent: "40.00" },
    { kind: "account", id: "c", name: "Charlie", jpyValue: "300", sharePercent: "30.00" },
    { kind: "account", id: "b", name: "Bravo", jpyValue: "200", sharePercent: "20.00" },
    { kind: "other", accountCount: 1, jpyValue: "100", sharePercent: "10.00" },
  ]);
});

test("bank and cash groups sum their converted accounts separately", () => {
  const view = convertTrackedAssets({
    today: TODAY,
    rates: RATES,
    accounts: [
      bank({ id: "b1", balance: "1000" }),
      bank({ id: "c1", accountKind: "cash", balance: "250" }),
      bank({ id: "c2", accountKind: "cash", currencyCode: "VND", balance: "100000" }),
    ],
  });
  assert.deepEqual(view.groups, [
    { kind: "bank", accountCount: 1, convertedCount: 1, jpyValue: "1000" },
    { kind: "cash", accountCount: 2, convertedCount: 2, jpyValue: "1130" },
  ]);
});

test("JPY accounts use no foreign rate, so the rate list names only foreign currencies", () => {
  const view = convertTrackedAssets({
    today: TODAY,
    rates: [{ currencyCode: "USD", rate: "150", effectiveOn: TODAY }],
    accounts: [bank({ id: "jp", balance: "1000" })],
  });
  assert.deepEqual(view.rates, []);
  assert.equal(view.accounts[0].rate.currencyCode, "JPY");
});

test("the allocation bar is normalised over its own positive segments, so an overdraft cannot push it past 100%", () => {
  const view = convertTrackedAssets({
    today: TODAY,
    rates: RATES,
    accounts: [
      bank({ id: "a", name: "Alpha", balance: "400" }),
      bank({ id: "b", name: "Bravo", balance: "200" }),
      bank({ id: "o", name: "Overdraft", balance: "-300" }),
    ],
  });
  // The table keeps the shares over the converted total (300): 133.33% and 66.66%, and the overdraft is -100.00%.
  assert.deepEqual(view.allocation.map((segment) => segment.sharePercent), ["133.33", "66.66"]);
  assert.equal(view.accounts.find((account) => account.id === "o").sharePercent, "-100.00");

  const widths = allocationBarWidths(view.allocation);
  assert.equal(widths.length, 2);
  assert.ok(Math.abs(widths[0] - 200 / 3) < 1e-9, `first width ${widths[0]}`);
  assert.ok(Math.abs(widths[1] - 100 / 3) < 1e-9, `second width ${widths[1]}`);
  assert.ok(Math.abs(widths.reduce((sum, width) => sum + width, 0) - 100) < 1e-9);
});

test("the amount visibility cookie is read only when hidden is set, and is written for a year, same-site, on the whole site", async () => {
  const { amountsHiddenFromCookie, amountVisibilityCookie, AMOUNT_VISIBILITY_COOKIE } = await import("../src/lib/dashboard/amount-visibility-cookie.ts");
  assert.equal(AMOUNT_VISIBILITY_COOKIE, "faylo_hide_amounts");
  assert.equal(amountsHiddenFromCookie("1"), true);
  assert.equal(amountsHiddenFromCookie("0"), false);
  assert.equal(amountsHiddenFromCookie(undefined), false);
  assert.equal(amountVisibilityCookie(true, false), "faylo_hide_amounts=1; Path=/; Max-Age=31536000; SameSite=Lax");
  assert.equal(amountVisibilityCookie(false, true), "faylo_hide_amounts=0; Path=/; Max-Age=31536000; SameSite=Lax; Secure");
});
