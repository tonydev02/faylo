import assert from "node:assert/strict";
import test from "node:test";
import { buildReviewScenario, shiftIsoDate, shiftMonth, tokyoDateParts } from "./review/scenario.mjs";

// Expected figures are written out from the mockup and the ticket, not derived from the builder.
const MOCKUP_SPEND = { Housing: 138000, Groceries: 84320, Transport: 38800, Travel: 185000, Shopping: 123340 };

// JPY reporting value: native JPY, or the resolved snapshot. Unresolved foreign items have no value.
function jpyReportingValue(transaction) {
  if (transaction.currency === "JPY") return Number(transaction.amount);
  return transaction.fx?.status === "resolved" ? Number(transaction.fx.jpyAmount) : null;
}

function currentMonthExpenses(scenario) {
  const prefix = scenario.monthStart.slice(0, 7);
  return scenario.transactions.filter((transaction) => transaction.kind === "expense" && transaction.occurredOn.startsWith(prefix));
}

function spendByCategory(scenario) {
  const totals = {};
  for (const transaction of currentMonthExpenses(scenario)) {
    const value = jpyReportingValue(transaction);
    if (value === null) continue;
    totals[transaction.category] = (totals[transaction.category] ?? 0) + value;
  }
  return totals;
}

test("the Tokyo date is taken in Asia/Tokyo, not UTC", () => {
  // 2026-12-17T16:00Z is already 2026-12-18 01:00 in Tokyo.
  assert.deepEqual(tokyoDateParts(new Date("2026-12-17T16:00:00Z")), { date: "2026-12-18", day: 18, monthStart: "2026-12-01" });
  // 2026-12-17T14:59Z is still 2026-12-17 23:59 in Tokyo.
  assert.deepEqual(tokyoDateParts(new Date("2026-12-17T14:59:00Z")), { date: "2026-12-17", day: 17, monthStart: "2026-12-01" });
});

test("the FX lookup window starts seven days before the transaction date across a month boundary", () => {
  assert.equal(shiftIsoDate("2026-12-03", -7), "2026-11-26");
  assert.equal(shiftIsoDate("2026-12-18", 0), "2026-12-18");
});

test("shiftMonth moves a month start by whole months, across a year boundary", () => {
  assert.equal(shiftMonth("2026-12-01", -2), "2026-10-01");
  assert.equal(shiftMonth("2026-01-01", -1), "2025-12-01");
});

test("scenario dates cover two earlier months plus the current month up to today, never beyond it", () => {
  for (const today of ["2026-12-18", "2026-12-02", "2026-12-01"]) {
    const scenario = buildReviewScenario(today);
    const trackedFrom = shiftMonth(scenario.monthStart, -2);
    assert.ok(scenario.transactions.length > 0);
    for (const transaction of scenario.transactions) {
      assert.ok(transaction.occurredOn >= trackedFrom, `${transaction.merchant} before the tracked period`);
      assert.ok(transaction.occurredOn <= today, `${transaction.merchant} after today ${today}`);
    }
    for (const account of scenario.accounts) {
      assert.equal(account.openingAsOf, trackedFrom, `${account.name} must be tracked from the first day of the earliest month`);
    }
  }
});

test("both earlier months have income and spending, so the Dashboard trend has completed history", () => {
  const scenario = buildReviewScenario("2026-12-18");
  for (const monthStart of [shiftMonth("2026-12-01", -2), shiftMonth("2026-12-01", -1)]) {
    const prefix = monthStart.slice(0, 7);
    const inMonth = scenario.transactions.filter((transaction) => transaction.occurredOn.startsWith(prefix));
    assert.ok(inMonth.some((transaction) => transaction.kind === "income"), `${prefix} needs income`);
    assert.ok(inMonth.some((transaction) => transaction.kind === "expense"), `${prefix} needs spending`);
  }
});

test("no account balance is driven negative by the synthetic movements", () => {
  const scenario = buildReviewScenario("2026-12-18");
  for (const account of scenario.accounts) {
    let balance = Number(account.openingBalance);
    for (const transaction of scenario.transactions) {
      for (const entry of transaction.entries) if (entry.account === account.key) balance += Number(entry.amount);
    }
    assert.ok(balance >= 0, `${account.name} ends at ${balance}`);
  }
});

test("the same day always produces the same scenario", () => {
  assert.deepEqual(buildReviewScenario("2026-12-18"), buildReviewScenario("2026-12-18"));
});

test("expense totals per category match the mockup figures", () => {
  const scenario = buildReviewScenario("2026-12-18");
  assert.deepEqual(spendByCategory(scenario), MOCKUP_SPEND);
});

test("income matches the mockup salary and budgets sit near and below their limits", () => {
  const scenario = buildReviewScenario("2026-12-18");
  const income = scenario.transactions.filter((transaction) => transaction.kind === "income" && transaction.occurredOn.startsWith("2026-12"));
  assert.equal(income.reduce((sum, transaction) => sum + Number(transaction.amount), 0), 425000);

  const limits = Object.fromEntries(scenario.budgets.map((budget) => [budget.category, Number(budget.limitJpy)]));
  assert.equal(limits.Housing, 140000); // 138,000 spent: near the limit
  assert.equal(limits.Groceries, 90000); // 84,320 spent: near the limit
  assert.equal(limits.Transport, 70000); // 38,800 spent: below the limit
});

test("the scenario has the required accounts, one missing rate and one card settlement", () => {
  const scenario = buildReviewScenario("2026-12-18");
  const currencies = new Set(scenario.accounts.filter((account) => account.kind !== "investment").map((account) => `${account.kind}:${account.currency}`));
  for (const required of ["bank:JPY", "cash:JPY", "cash:USD", "cash:VND"]) assert.ok(currencies.has(required), `missing ${required}`);
  assert.ok(scenario.accounts.some((account) => account.kind === "investment"), "an investment account is required");
  assert.ok(scenario.accounts.some((account) => account.kind !== "investment" && account.includeInAssets === false), "an excluded cash account (Old wallet) is required");

  const unresolved = scenario.transactions.filter((transaction) => transaction.fx?.status === "unavailable");
  assert.equal(unresolved.length, 1);
  assert.equal(unresolved[0].currency, "USD");

  const settlements = scenario.transactions.filter((transaction) => transaction.kind === "card_settlement");
  assert.equal(settlements.length, 1);
  assert.equal(settlements[0].category, null);
  assert.equal(settlements[0].amount, "32000");

  const contributions = scenario.transactions.filter((transaction) => transaction.kind === "transfer");
  assert.equal(contributions.length, 1);
  assert.equal(contributions[0].amount, "150000");
});

test("foreign-currency cash accounts are sized like the mockup's visible allocation segments", () => {
  const scenario = buildReviewScenario("2026-12-18");
  const travel = scenario.accounts.find((account) => account.key === "travel");
  const hanoi = scenario.accounts.find((account) => account.key === "hanoi");
  assert.equal(travel.currency, "USD");
  assert.equal(travel.openingBalance, "2500.00");
  assert.equal(hanoi.currency, "VND");
  assert.equal(hanoi.openingBalance, "30000000");
});

test("the five most recent activity rows include one income row, as in the mockup", () => {
  const scenario = buildReviewScenario("2026-12-18");
  const latestFive = [...scenario.transactions]
    .sort((a, b) => b.occurredOn.localeCompare(a.occurredOn))
    .slice(0, 5);
  assert.ok(latestFive.some((transaction) => transaction.kind === "income"), "no income row in the latest five");
});

test("rate-cache seeds give USD and VND a fresh rate dated today, outside the monthly totals", () => {
  const scenario = buildReviewScenario("2026-12-18");
  const byCurrency = Object.fromEntries(scenario.rateSeeds.map((seed) => [seed.currency, seed]));
  assert.deepEqual(Object.keys(byCurrency).sort(), ["USD", "VND"]);
  for (const seed of scenario.rateSeeds) assert.equal(seed.effectiveOn, "2026-12-18");
  assert.equal(byCurrency.USD.rate, "150.25");
  assert.equal(byCurrency.VND.rate, "0.0059");

  assert.equal(scenario.rateSeedTransactions.length, 2);
  for (const seedTransaction of scenario.rateSeedTransactions) {
    assert.equal(seedTransaction.voidReason.length > 0, true);
    assert.equal(seedTransaction.occurredOn, "2026-12-18");
    assert.equal(scenario.transactions.includes(seedTransaction), false, "seed transactions must not join the reported set");
  }
  assert.deepEqual(spendByCategory(scenario), MOCKUP_SPEND);
});
