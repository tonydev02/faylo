import assert from "node:assert/strict";
import test from "node:test";
import { buildAccountTableGroups } from "../src/lib/tracked-assets/account-table.ts";
import { buildTrackedAssetLine, parseInvestmentDailyBalanceRows } from "../src/lib/tracked-assets/balance-line.ts";
import { buildNetWorthAccounts } from "../src/lib/tracked-assets/net-worth-accounts.ts";
import { convertTrackedAssets, netWorthNoteKey } from "../src/lib/tracked-assets/conversion.ts";

// Issue #108: investment values in Estimated net worth. Synthetic accounts and amounts only.
const TODAY = "2026-12-18";
const RATES = [
  { currencyCode: "USD", rate: "150", effectiveOn: TODAY },
  { currencyCode: "VND", rate: "0.0088", effectiveOn: TODAY },
];
const BANK = "11111111-1111-4111-8111-111111111111";
const SBI = "22222222-2222-4222-8222-222222222222";
const BROKERAGE = "33333333-3333-4333-8333-333333333333";
const GOLD_LIKE = "44444444-4444-4444-8444-444444444444";

const bank = (overrides = {}) => ({
  id: BANK,
  name: "Everyday",
  accountKind: "bank",
  currencyCode: "JPY",
  balance: "0",
  status: "active",
  includeInAssets: true,
  ...overrides,
});

const investment = (overrides = {}) => ({
  id: SBI,
  name: "SBI Securities",
  accountKind: "investment",
  currencyCode: "JPY",
  balance: "1212400",
  valuedOn: "2026-12-15",
  stale: false,
  status: "active",
  includeInAssets: true,
  ...overrides,
});

test("an included investment with a value counts in the total, its share and the allocation", () => {
  const view = convertTrackedAssets({
    today: TODAY,
    rates: RATES,
    accounts: [bank({ balance: "425000" }), investment()],
  });
  assert.equal(view.total.jpyValue, "1637400");
  assert.equal(view.total.includedCount, 2);
  assert.equal(view.accounts.find((account) => account.id === SBI).kind, "investment");
  assert.equal(view.accounts.find((account) => account.id === SBI).status, "converted");
  // 1212400 / 1637400 = 74.044...%, 425000 / 1637400 = 25.955...%: both truncated, never rounded.
  assert.equal(view.accounts.find((account) => account.id === SBI).sharePercent, "74.04");
  assert.equal(view.accounts.find((account) => account.id === BANK).sharePercent, "25.95");
  assert.deepEqual(view.allocation.map((segment) => segment.name), ["SBI Securities", "Everyday"]);
});

test("a foreign-currency investment converts at the latest daily rate, in whole yen per account", () => {
  const view = convertTrackedAssets({
    today: TODAY,
    rates: RATES,
    accounts: [investment({ id: GOLD_LIKE, name: "US fund", currencyCode: "USD", balance: "100.50" })],
  });
  assert.equal(view.accounts[0].jpyValue, "15075");
  assert.equal(view.total.jpyValue, "15075");
});

test("an included investment with no value is left out of the total, shares and allocation, and is not shown as zero", () => {
  const view = convertTrackedAssets({
    today: TODAY,
    rates: RATES,
    accounts: [
      bank({ balance: "1000" }),
      investment({ id: BROKERAGE, name: "Brokerage 2", balance: null, valuedOn: null }),
    ],
  });
  const brokerage = view.accounts.find((account) => account.id === BROKERAGE);
  assert.equal(brokerage.status, "no-value");
  assert.equal(brokerage.jpyValue, null);
  assert.equal(brokerage.sharePercent, null);
  assert.equal(view.total.jpyValue, "1000");
  assert.deepEqual(view.allocation, [{ kind: "account", id: BANK, name: "Everyday", jpyValue: "1000", sharePercent: "100.00" }]);
  assert.equal(view.unavailableBalanceCount, 0, "a no-value investment is listed in the notes, not counted as an unavailable balance");
  assert.deepEqual(view.notes, [{ accountId: BROKERAGE, kind: "no-value", text: "Brokerage 2: no value yet, not counted" }]);
});

test("an investment with no value and no rate is reported as no value, not as a missing rate", () => {
  const view = convertTrackedAssets({
    today: TODAY,
    rates: [],
    accounts: [investment({ id: GOLD_LIKE, name: "US fund", currencyCode: "USD", balance: null, valuedOn: null })],
  });
  assert.equal(view.accounts[0].status, "no-value");
  assert.deepEqual(view.exclusions, []);
});

test("a stale investment value still counts, is marked stale and is listed in the notes with its date", () => {
  const view = convertTrackedAssets({
    today: TODAY,
    rates: RATES,
    accounts: [bank({ balance: "1000" }), investment({ valuedOn: "2026-11-12", stale: true, balance: "1212400" })],
  });
  const sbi = view.accounts.find((account) => account.id === SBI);
  assert.equal(sbi.status, "converted");
  assert.equal(sbi.stale, true);
  assert.equal(view.total.jpyValue, "1213400", "stale values are still in the total");
  assert.deepEqual(view.notes, [{ accountId: SBI, kind: "stale-value", text: "SBI Securities: value last updated Nov 12" }]);
});

test("a fresh investment value is not marked stale and is not listed in the notes", () => {
  const view = convertTrackedAssets({ today: TODAY, rates: RATES, accounts: [investment()] });
  assert.equal(view.accounts[0].stale, false);
  assert.deepEqual(view.notes, []);
});

test("a stale rate is still used and marked, separately from a stale value", () => {
  const view = convertTrackedAssets({
    today: TODAY,
    rates: [{ currencyCode: "USD", rate: "150", effectiveOn: "2026-12-01" }],
    accounts: [investment({ id: GOLD_LIKE, name: "US fund", currencyCode: "USD", balance: "100" })],
  });
  assert.equal(view.total.jpyValue, "15000");
  assert.equal(view.rates[0].stale, true);
  assert.equal(view.accounts[0].stale, false, "the rate is stale, not the value");
  assert.deepEqual(view.notes, []);
});

test("an investment in a currency with no rate is excluded, the amount is stated, and it is not a note", () => {
  const view = convertTrackedAssets({
    today: TODAY,
    rates: RATES,
    accounts: [
      bank({ balance: "1000" }),
      investment({ id: GOLD_LIKE, name: "THB fund", currencyCode: "THB", balance: "5000" }),
    ],
  });
  assert.equal(view.total.jpyValue, "1000");
  assert.equal(view.isPartial, true);
  assert.deepEqual(view.exclusions, [{ currencyCode: "THB", nativeAmount: "5000.00", accountCount: 1 }]);
  assert.equal(view.accounts.find((account) => account.id === GOLD_LIKE).status, "rate-missing");
  assert.deepEqual(view.notes, [], "the missing rate stays in the visible exclusion text, not the notes box");
});

test("allocation keeps the top three accounts by value across bank and investment accounts and groups the rest as Other", () => {
  const accounts = [
    bank({ id: "b1", name: "One", balance: "500" }),
    investment({ id: "i1", name: "Two", balance: "400" }),
    bank({ id: "b2", name: "Three", balance: "300" }),
    investment({ id: "i2", name: "Four", balance: "200" }),
    investment({ id: "i3", name: "Five", balance: "100" }),
  ];
  const view = convertTrackedAssets({ today: TODAY, rates: RATES, accounts });
  assert.equal(view.total.jpyValue, "1500");
  assert.deepEqual(view.allocation, [
    { kind: "account", id: "b1", name: "One", jpyValue: "500", sharePercent: "33.33" },
    { kind: "account", id: "i1", name: "Two", jpyValue: "400", sharePercent: "26.66" },
    { kind: "account", id: "b2", name: "Three", jpyValue: "300", sharePercent: "20.00" },
    { kind: "other", accountCount: 2, jpyValue: "300", sharePercent: "20.00" },
  ]);
});

test("when the investment values cannot be read, the total and allocation are unavailable rather than silently partial", () => {
  const { accounts, investmentsUnavailable } = buildNetWorthAccounts(
    [bank({ balance: "1000" }), { id: SBI, name: "SBI Securities", accountKind: "investment", currencyCode: "JPY", balance: "1212400", status: "active", includeInAssets: true }],
    null,
  );
  assert.equal(investmentsUnavailable, true);
  const view = convertTrackedAssets({ today: TODAY, rates: RATES, accounts, investmentsUnavailable });
  assert.equal(view.total.jpyValue, null);
  assert.deepEqual(view.allocation, []);
  assert.equal(view.investmentsUnavailable, true);
  assert.equal(view.accounts.find((account) => account.id === SBI).status, "value-unavailable");
  assert.equal(view.accounts.find((account) => account.id === BANK).jpyValue, "1000", "bank accounts still convert");
});

test("a failed investment read with no included investment accounts makes no difference", () => {
  const result = buildNetWorthAccounts(
    [bank({ balance: "1000" }), { id: SBI, name: "Off", accountKind: "investment", currencyCode: "JPY", balance: null, status: "active", includeInAssets: false }],
    null,
  );
  assert.equal(result.investmentsUnavailable, false);
});

test("buildNetWorthAccounts takes an investment's value from the value read, never its ledger contributions", () => {
  const { accounts } = buildNetWorthAccounts(
    [
      { id: SBI, name: "SBI Securities", accountKind: "investment", currencyCode: "JPY", balance: "50000", status: "active", includeInAssets: true },
      { id: BROKERAGE, name: "Brokerage 2", accountKind: "investment", currencyCode: "JPY", balance: "420000", status: "active", includeInAssets: true },
    ],
    [
      { accountId: SBI, hasValue: false, balance: null, valuedOn: null, stale: false },
      { accountId: BROKERAGE, hasValue: true, balance: "430000", valuedOn: "2026-12-17", stale: false },
    ],
  );
  const sbi = accounts.find((account) => account.id === SBI);
  const brokerage = accounts.find((account) => account.id === BROKERAGE);
  assert.equal(sbi.balance, null, "contributions never stand in for a value");
  assert.equal(brokerage.balance, "430000", "the typed value plus later movements is the value");
  assert.equal(brokerage.valuedOn, "2026-12-17");
});

test("two included investments with the same name and no value each get a note, with distinct keys", () => {
  const view = convertTrackedAssets({
    today: TODAY,
    rates: RATES,
    accounts: [
      investment({ id: "p", name: "Brokerage", balance: null, valuedOn: null }),
      investment({ id: "q", name: "Brokerage", balance: null, valuedOn: null }),
    ],
  });
  assert.deepEqual(view.notes.map((note) => note.text), [
    "Brokerage: no value yet, not counted",
    "Brokerage: no value yet, not counted",
  ]);
  const keys = view.notes.map(netWorthNoteKey);
  assert.equal(new Set(keys).size, 2, "each note needs its own React key");
});

test("notes list stale values and no-value accounts by account name, and skip accounts that are not included", () => {
  const view = convertTrackedAssets({
    today: TODAY,
    rates: RATES,
    accounts: [
      investment({ id: "z", name: "Zeta", balance: null, valuedOn: null }),
      investment({ id: "a", name: "Alpha", valuedOn: "2026-11-12", stale: true }),
      investment({ id: "m", name: "Mid", includeInAssets: false, balance: null, valuedOn: null }),
      investment({ id: "x", name: "Old", status: "archived", balance: null, valuedOn: null }),
    ],
  });
  assert.deepEqual(view.notes.map((note) => note.text), [
    "Alpha: value last updated Nov 12",
    "Zeta: no value yet, not counted",
  ]);
});

test("account table groups include Investments with its no-value count and keep Bank and Cash rows", () => {
  const view = convertTrackedAssets({
    today: TODAY,
    rates: RATES,
    accounts: [
      bank({ balance: "1000" }),
      bank({ id: "c", name: "Wallet", accountKind: "cash", balance: "200" }),
      investment({ balance: "1212400" }),
      investment({ id: BROKERAGE, name: "Brokerage 2", balance: null, valuedOn: null }),
    ],
  });
  const groups = buildAccountTableGroups(view);
  assert.deepEqual(groups.map((group) => group.kind), ["bank", "cash", "investment"]);
  const investments = groups.find((group) => group.kind === "investment");
  assert.equal(investments.accountCount, 2);
  assert.equal(investments.excludedCount, 1);
  assert.equal(investments.noValueCount, 1);
  assert.equal(investments.jpyValue, "1212400");
  assert.equal(investments.rows.find((row) => row.id === BROKERAGE).status, "no-value");
});

test("a Dashboard row for a valued investment carries its value, not its ledger balance", () => {
  const view = convertTrackedAssets({
    today: TODAY,
    rates: RATES,
    accounts: [investment({ balance: "1212400" })],
  });
  const row = buildAccountTableGroups(view).find((group) => group.kind === "investment").rows[0];
  assert.equal(row.nativeBalance, "1212400");
  assert.equal(row.jpyValue, "1212400");
  assert.equal(row.stale, false);
});

test("the investment rows of the daily history parse with the joining value and reject malformed amounts", () => {
  const valid = {
    account_id: SBI,
    currency_code: "JPY",
    joined_on: "2026-12-16",
    joining_balance: "500000",
    balance_date: "2026-12-16",
    balance: "500000",
  };
  assert.deepEqual(parseInvestmentDailyBalanceRows([valid]), [{
    accountId: SBI,
    accountKind: "investment",
    currencyCode: "JPY",
    openingAsOf: "2026-12-16",
    openingBalance: "500000",
    balanceDate: "2026-12-16",
    balance: "500000",
  }]);
  assert.equal(parseInvestmentDailyBalanceRows([{ ...valid, balance: 500000 }]), null, "JSON numbers are not money");
  assert.equal(parseInvestmentDailyBalanceRows([{ ...valid, joining_balance: "5e5" }]), null);
  assert.equal(parseInvestmentDailyBalanceRows([{ ...valid, joined_on: "16/12/2026" }]), null);
  assert.equal(parseInvestmentDailyBalanceRows([{ ...valid, account_id: "not-a-uuid" }]), null);
  assert.equal(parseInvestmentDailyBalanceRows({}), null, "a non-array response is rejected");
  assert.deepEqual(parseInvestmentDailyBalanceRows([]), [], "no investment rows is a valid empty history");
});

// The line and the card total come from the same rows, so the last point of the line must equal the card total.
test("the investment line joins at its first valuation, counts later movement as growth, and ends on the card total", () => {
  const bankRows = ["2026-12-11", "2026-12-12", "2026-12-13", "2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18"]
    .map((balanceDate) => ({
      accountId: BANK,
      accountKind: "bank",
      currencyCode: "JPY",
      openingAsOf: "2026-01-01",
      openingBalance: "0",
      balanceDate,
      balance: "1000",
    }));
  const investmentRows = [
    { balanceDate: "2026-12-16", balance: "500000" },
    { balanceDate: "2026-12-17", balance: "500000" },
    { balanceDate: "2026-12-18", balance: "520000" },
  ].map((row) => ({
    accountId: SBI,
    accountKind: "investment",
    currencyCode: "JPY",
    openingAsOf: "2026-12-16",
    openingBalance: "500000",
    ...row,
  }));
  const rows = [...bankRows, ...investmentRows];

  const line = buildTrackedAssetLine({ rows, rates: RATES, today: TODAY, days: 7 });
  assert.equal(line.startDate, "2026-12-11");
  assert.deepEqual(line.added, [{ accountId: SBI, date: "2026-12-16", jpyValue: "500000" }]);
  assert.equal(line.points.find((point) => point.date === "2026-12-15").jpyValue, "1000", "no investment value before its first valuation");
  assert.equal(line.points.at(-1).jpyValue, "521000");
  // Start 1000, end 521000, less the 500000 joining value of SBI (its first valuation, inside the window). The rest is
  // growth: the 20000 by which SBI's value moved from 500000 to 520000 on 2026-12-18 is a movement, not a join.
  assert.deepEqual(line.change, { jpy: "20000", percent: "2000.00" });

  const view = convertTrackedAssets({
    today: TODAY,
    rates: RATES,
    accounts: [bank({ balance: "1000" }), investment({ balance: "520000", valuedOn: "2026-12-18" })],
  });
  assert.equal(view.total.jpyValue, line.points.at(-1).jpyValue, "the line's last day equals the card total");
});

test("an investment with no rows in the window has no point, marker or change, and an excluded account is left out of the line", () => {
  const rows = [{
    accountId: SBI,
    accountKind: "investment",
    currencyCode: "JPY",
    openingAsOf: "2026-12-16",
    openingBalance: "500000",
    balanceDate: "2026-12-16",
    balance: "500000",
  }];
  const line = buildTrackedAssetLine({ rows, rates: RATES, today: TODAY, days: 7, excludedAccountIds: [SBI] });
  assert.deepEqual(line.points, []);
  assert.deepEqual(line.added, []);
  assert.equal(line.change, null);
});
