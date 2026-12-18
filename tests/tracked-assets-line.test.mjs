import assert from "node:assert/strict";
import test from "node:test";
import { addDays, buildTrackedAssetLine, parseDailyBalanceRows } from "../src/lib/tracked-assets/balance-line.ts";
import { convertTrackedAssets } from "../src/lib/tracked-assets/conversion.ts";

const TODAY = "2026-12-18";
const BANK_A = "11111111-1111-4111-8111-111111111111";
const CASH_B = "22222222-2222-4222-8222-222222222222";
const RATES = [{ currencyCode: "USD", rate: "150", effectiveOn: TODAY }];

function row(accountId, balanceDate, balance, extra = {}) {
  return {
    accountId,
    accountKind: "bank",
    currencyCode: "JPY",
    openingAsOf: "2026-01-01",
    balanceDate,
    balance,
    ...extra,
  };
}

// JPY bank A opened long before the window; USD cash B opened 2026-12-15 at 10 USD (1500 JPY at 150).
function fixtureRows() {
  const rows = [];
  for (let day = 11; day <= 18; day += 1) {
    const date = `2026-12-${String(day).padStart(2, "0")}`;
    rows.push(row(BANK_A, date, day >= 16 ? "1200" : "1000"));
    if (day >= 15) rows.push(row(CASH_B, date, "10", { accountKind: "cash", currencyCode: "USD", openingAsOf: "2026-12-15" }));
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

test("the change excludes value that joined in the period and the joining account is marked", () => {
  const line = buildTrackedAssetLine({ rows: fixtureRows(), rates: RATES, today: TODAY, days: 7 });

  // End 2700 - start 1000 = 1700 gross, of which 1500 is the account added on 12-15 (not growth).
  assert.deepEqual(line.change, { jpy: "200", percent: "20.0" });
  assert.deepEqual(line.added, [{ accountId: CASH_B, date: "2026-12-15", jpyValue: "1500" }]);
});

test("an account opened on the starting day is already in the starting total, so it is neither a marker nor change", () => {
  const rows = fixtureRows().filter((entry) => entry.accountId !== CASH_B);
  for (let day = 11; day <= 18; day += 1) {
    rows.push(row(CASH_B, `2026-12-${String(day).padStart(2, "0")}`, "10", { accountKind: "cash", currencyCode: "USD", openingAsOf: "2026-12-11" }));
  }
  const line = buildTrackedAssetLine({ rows, rates: RATES, today: TODAY, days: 7 });

  assert.deepEqual(line.added, []);
  assert.equal(line.points[0].jpyValue, "2500");
  assert.deepEqual(line.change, { jpy: "200", percent: "8.0" });
});

test("the last day of the line equals the card total from the same rows and rates", () => {
  const rows = fixtureRows();
  const line = buildTrackedAssetLine({ rows, rates: RATES, today: TODAY, days: 90 });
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
  const rows = fixtureRows();
  const line = buildTrackedAssetLine({ rows, rates: [], today: TODAY, days: 7 });

  assert.deepEqual(line.points.map((point) => point.jpyValue), ["1000", "1000", "1000", "1000", "1000", "1200", "1200", "1200"]);
  assert.deepEqual(line.added, []);
  assert.deepEqual(line.change, { jpy: "200", percent: "20.0" });
});

test("the 30D window covers 31 daily points from thirty days before today", () => {
  const rows = fixtureRows();
  for (let day = 0; day < 23; day += 1) {
    rows.push(row(BANK_A, addDays("2026-11-18", day), "1000"));
  }
  const line = buildTrackedAssetLine({ rows, rates: RATES, today: TODAY, days: 30 });

  assert.equal(line.startDate, "2026-11-18");
  assert.equal(line.points.length, 31);
  assert.equal(line.points[0].date, "2026-11-18");
  assert.equal(line.points.at(-1).date, TODAY);
  assert.equal(line.points[0].jpyValue, "1000");
  assert.deepEqual(line.change, { jpy: "200", percent: "20.0" });
});

test("a period that starts with no included value shows no percent", () => {
  const rows = fixtureRows().filter((entry) => entry.accountId === CASH_B);
  const line = buildTrackedAssetLine({ rows, rates: RATES, today: TODAY, days: 7 });

  assert.equal(line.points[0].jpyValue, "0");
  assert.deepEqual(line.change, { jpy: "0", percent: null });
});

test("parseDailyBalanceRows accepts exact decimal balances and rejects malformed rows", () => {
  const valid = {
    account_id: BANK_A,
    account_kind: "bank",
    currency_code: "JPY",
    opening_as_of: "2026-01-01",
    balance_date: "2026-12-18",
    balance: "1200.50",
  };
  assert.deepEqual(parseDailyBalanceRows([valid]), [{
    accountId: BANK_A,
    accountKind: "bank",
    currencyCode: "JPY",
    openingAsOf: "2026-01-01",
    balanceDate: "2026-12-18",
    balance: "1200.50",
  }]);
  assert.equal(parseDailyBalanceRows([{ ...valid, balance: 1200 }]), null, "JSON numbers are not money");
  assert.equal(parseDailyBalanceRows([{ ...valid, balance: "1e3" }]), null, "exponent notation is rejected");
  assert.equal(parseDailyBalanceRows([{ ...valid, account_kind: "investment" }]), null, "investment accounts are not in the line");
  assert.equal(parseDailyBalanceRows([{ ...valid, balance_date: "18/12/2026" }]), null, "dates must be ISO dates");
  assert.equal(parseDailyBalanceRows({}), null, "a non-array response is rejected");
});
