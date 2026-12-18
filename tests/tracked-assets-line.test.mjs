import assert from "node:assert/strict";
import test from "node:test";
import { addDays, buildTrackedAssetLine, markerDates, parseDailyBalanceRows } from "../src/lib/tracked-assets/balance-line.ts";
import { convertTrackedAssets } from "../src/lib/tracked-assets/conversion.ts";
import { percentOf } from "../src/lib/percent.ts";
import { smoothLinePath } from "../src/lib/tracked-assets/chart-path.ts";

const TODAY = "2026-12-18";
const BANK_A = "11111111-1111-4111-8111-111111111111";
const CASH_B = "22222222-2222-4222-8222-222222222222";
const CASH_C = "33333333-3333-4333-8333-333333333333";
const CASH_D = "44444444-4444-4444-8444-444444444444";
const RATES = [{ currencyCode: "USD", rate: "150", effectiveOn: TODAY }];

function row(accountId, balanceDate, balance, extra = {}) {
  return {
    accountId,
    accountKind: "bank",
    currencyCode: "JPY",
    openingAsOf: "2026-01-01",
    openingBalance: "0",
    balanceDate,
    balance,
    ...extra,
  };
}

const day = (value) => `2026-12-${String(value).padStart(2, "0")}`;

// JPY bank A opened long before the window; USD cash B opened 2026-12-15 at 10 USD (1500 JPY at 150).
function fixtureRows() {
  const rows = [];
  for (let value = 11; value <= 18; value += 1) {
    rows.push(row(BANK_A, day(value), value >= 16 ? "1200" : "1000", { openingBalance: "1000" }));
    if (value >= 15) {
      rows.push(row(CASH_B, day(value), "10", { accountKind: "cash", currencyCode: "USD", openingAsOf: "2026-12-15", openingBalance: "10" }));
    }
  }
  return rows;
}

test("the 7D line sums each day's converted balances across the accounts open that day", () => {
  const line = buildTrackedAssetLine({ rows: fixtureRows(), rates: RATES, today: TODAY, days: 7 });

  assert.equal(line.startDate, "2026-12-11");
  assert.equal(line.endDate, TODAY);
  assert.deepEqual(
    line.points.map((point) => [point.date, point.jpyValue]),
    [
      ["2026-12-11", "1000"],
      ["2026-12-12", "1000"],
      ["2026-12-13", "1000"],
      ["2026-12-14", "1000"],
      ["2026-12-15", "2500"],
      ["2026-12-16", "2700"],
      ["2026-12-17", "2700"],
      ["2026-12-18", "2700"],
    ],
  );
});

test("the change excludes the opening value of an account that joined in the period, and the joining account is marked", () => {
  const line = buildTrackedAssetLine({ rows: fixtureRows(), rates: RATES, today: TODAY, days: 7 });

  // End 2700 - start 1000 = 1700 gross, of which 1500 is the account's opening value on 12-15 (not growth).
  assert.deepEqual(line.change, { jpy: "200", percent: "20.00" });
  assert.deepEqual(line.added, [{ accountId: CASH_B, date: "2026-12-15", jpyValue: "1500" }]);
});

test("an account opened on the starting day is already in the starting total, so it is neither a marker nor change", () => {
  const rows = fixtureRows().filter((entry) => entry.accountId !== CASH_B);
  for (let value = 11; value <= 18; value += 1) {
    rows.push(row(CASH_B, day(value), "10", { accountKind: "cash", currencyCode: "USD", openingAsOf: day(11), openingBalance: "10" }));
  }
  const line = buildTrackedAssetLine({ rows, rates: RATES, today: TODAY, days: 7 });

  assert.deepEqual(line.added, []);
  assert.equal(line.points[0].jpyValue, "2500");
  assert.deepEqual(line.change, { jpy: "200", percent: "8.00" });
});

test("a same-day funding transfer from an existing account nets to zero change, not a drop", () => {
  // A has 1000, then 300 moves to the new account B on 12-15. B's opening balance is 0; its 300 arrives on 12-15.
  const rows = [];
  for (let value = 11; value <= 18; value += 1) {
    rows.push(row(BANK_A, day(value), value >= 15 ? "700" : "1000", { openingBalance: "1000" }));
    if (value >= 15) rows.push(row(CASH_B, day(value), "300", { openingAsOf: "2026-12-15", openingBalance: "0" }));
  }
  const line = buildTrackedAssetLine({ rows, rates: [], today: TODAY, days: 7 });

  assert.equal(line.points.find((point) => point.date === "2026-12-15").jpyValue, "1000");
  assert.deepEqual(line.added, [{ accountId: CASH_B, date: "2026-12-15", jpyValue: "0" }]);
  assert.deepEqual(line.change, { jpy: "0", percent: "0.00" });
});

test("two accounts opened on the same day are both reported, mark one day, and neither counts as growth", () => {
  const rows = [];
  for (let value = 11; value <= 18; value += 1) {
    rows.push(row(BANK_A, day(value), "1000", { openingBalance: "1000" }));
    if (value >= 15) {
      rows.push(row(CASH_C, day(value), "100", { openingAsOf: "2026-12-15", openingBalance: "100" }));
      rows.push(row(CASH_D, day(value), "50", { openingAsOf: "2026-12-15", openingBalance: "50" }));
    }
  }
  const line = buildTrackedAssetLine({ rows, rates: [], today: TODAY, days: 7 });

  assert.equal(line.added.length, 2);
  assert.deepEqual(markerDates(line), ["2026-12-15"]);
  assert.deepEqual(line.change, { jpy: "0", percent: "0.00" });
});

test("the line starts on the first day an included account has a balance, not at zero before any opening", () => {
  const rows = fixtureRows().filter((entry) => entry.accountId === CASH_B);
  const line = buildTrackedAssetLine({ rows, rates: RATES, today: TODAY, days: 7 });

  assert.deepEqual(line.points.map((point) => point.date), ["2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18"]);
  assert.equal(line.points[0].jpyValue, "1500");
  assert.deepEqual(line.change, { jpy: "0", percent: null }, "no starting value means no percent");
});

test("a period with no included account has no points and no change", () => {
  const line = buildTrackedAssetLine({ rows: [], rates: RATES, today: TODAY, days: 7 });

  assert.deepEqual(line.points, []);
  assert.equal(line.change, null);
});

test("the 30D window covers 31 daily points from thirty days before today", () => {
  const rows = fixtureRows();
  for (let offset = 0; offset < 23; offset += 1) {
    rows.push(row(BANK_A, addDays("2026-11-18", offset), "1000", { openingBalance: "1000" }));
  }
  const line = buildTrackedAssetLine({ rows, rates: RATES, today: TODAY, days: 30 });

  assert.equal(line.startDate, "2026-11-18");
  assert.equal(line.points.length, 31);
  assert.equal(line.points[0].date, "2026-11-18");
  assert.equal(line.points.at(-1).date, TODAY);
  assert.equal(line.points[0].jpyValue, "1000");
  assert.deepEqual(line.change, { jpy: "200", percent: "20.00" });
});

test("a JPY rate or a malformed currency code in the rates is ignored", () => {
  const line = buildTrackedAssetLine({
    rows: fixtureRows(),
    rates: [{ currencyCode: "JPY", rate: "999", effectiveOn: TODAY }, { currencyCode: "usd", rate: "150", effectiveOn: TODAY }],
    today: TODAY,
    days: 7,
  });

  // Account A stays at face value (JPY), and B has no valid USD rate so it is left out of every day.
  assert.deepEqual(line.points.map((point) => point.jpyValue), ["1000", "1000", "1000", "1000", "1000", "1200", "1200", "1200"]);
  assert.deepEqual(line.added, []);
});

test("the last day of the line equals the card total from the same rows and rates", () => {
  const line = buildTrackedAssetLine({ rows: fixtureRows(), rates: RATES, today: TODAY, days: 90 });
  const view = convertTrackedAssets({
    today: TODAY,
    rates: RATES,
    accounts: [
      { id: BANK_A, name: "Everyday", accountKind: "bank", currencyCode: "JPY", balance: "1200", status: "active", includeInAssets: true },
      { id: CASH_B, name: "Travel", accountKind: "cash", currencyCode: "USD", balance: "10", status: "active", includeInAssets: true },
    ],
  });

  assert.equal(line.points.at(-1).jpyValue, view.total.jpyValue);
  assert.equal(view.total.jpyValue, "2700");
});

test("an account whose currency has no rate is left out of every day and gets no marker", () => {
  const line = buildTrackedAssetLine({ rows: fixtureRows(), rates: [], today: TODAY, days: 7 });

  assert.deepEqual(line.points.map((point) => point.jpyValue), ["1000", "1000", "1000", "1000", "1000", "1200", "1200", "1200"]);
  assert.deepEqual(line.added, []);
  assert.deepEqual(line.change, { jpy: "200", percent: "20.00" });
});

test("the percent of the starting total has two decimals and truncates toward zero (owner decision)", () => {
  assert.equal(percentOf(200n, 1000n), "20.00");
  assert.equal(percentOf(-50n, 1000n), "-5.00");
  assert.equal(percentOf(1n, 3n), "33.33");
  assert.equal(percentOf(2n, 3n), "66.66", "66.666% truncates, it does not round to 66.67");
  assert.equal(percentOf(1n, 0n), null);
});

test("parseDailyBalanceRows accepts exact decimal balances and rejects malformed rows", () => {
  const valid = {
    account_id: BANK_A,
    account_kind: "bank",
    currency_code: "JPY",
    opening_as_of: "2026-01-01",
    opening_balance: "1000",
    balance_date: "2026-12-18",
    balance: "1200.50",
  };
  assert.deepEqual(parseDailyBalanceRows([valid]), [{
    accountId: BANK_A,
    accountKind: "bank",
    currencyCode: "JPY",
    openingAsOf: "2026-01-01",
    openingBalance: "1000",
    balanceDate: "2026-12-18",
    balance: "1200.50",
  }]);
  assert.equal(parseDailyBalanceRows([{ ...valid, balance: 1200 }]), null, "JSON numbers are not money");
  assert.equal(parseDailyBalanceRows([{ ...valid, balance: "1e3" }]), null, "exponent notation is rejected");
  assert.equal(parseDailyBalanceRows([{ ...valid, opening_balance: undefined }]), null, "the opening balance is required");
  assert.equal(parseDailyBalanceRows([{ ...valid, account_kind: "investment" }]), null, "investment accounts are not in the line");
  assert.equal(parseDailyBalanceRows([{ ...valid, balance_date: "18/12/2026" }]), null, "dates must be ISO dates");
  assert.equal(parseDailyBalanceRows({}), null, "a non-array response is rejected");
});

test("the line path is a smooth curve through each point with horizontal tangents, so it never overshoots", () => {
  assert.equal(smoothLinePath([]), "");
  assert.equal(smoothLinePath([{ x: 0, y: 10 }, { x: 10, y: 20 }]), "M0.0 10.0 C5.0 10.0 5.0 20.0 10.0 20.0");
  const path = smoothLinePath([{ x: 0, y: 5 }, { x: 10, y: 1 }, { x: 20, y: 9 }, { x: 30, y: 2 }]);
  assert.equal(path.match(/M/g).length, 1);
  assert.equal(path.match(/C/g).length, 3);
});

test("an account whose current balance cannot be loaded is left out of the line as well as the total", () => {
  const accounts = [
    { id: BANK_A, name: "Everyday", accountKind: "bank", currencyCode: "JPY", balance: "1200", status: "active", includeInAssets: true },
    { id: CASH_B, name: "Travel", accountKind: "cash", currencyCode: "USD", balance: null, status: "active", includeInAssets: true },
  ];
  const view = convertTrackedAssets({ today: TODAY, rates: RATES, accounts });
  assert.equal(view.total.jpyValue, "1200");

  const line = buildTrackedAssetLine({ rows: fixtureRows(), rates: RATES, today: TODAY, days: 7, excludedAccountIds: [CASH_B] });
  assert.equal(line.points.at(-1).jpyValue, view.total.jpyValue, "the last point agrees with the card total");
  assert.deepEqual(line.points.map((point) => point.jpyValue), ["1000", "1000", "1000", "1000", "1000", "1200", "1200", "1200"]);
  assert.deepEqual(line.added, [], "the excluded account's joining day is not a marker");
  assert.deepEqual(line.change, { jpy: "200", percent: "20.00" });
});
