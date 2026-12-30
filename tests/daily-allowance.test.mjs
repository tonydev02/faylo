import assert from "node:assert/strict";
import test from "node:test";
import { budgetLeft, budgetSummaryModel, budgetTotals, monthlyBudgetSummaryModel, periodBudgetLeft } from "../src/lib/categories/figures.ts";
import { healthCounts } from "../src/lib/categories/health.ts";
import { periodExpenseSpend, periodSummaryEntries, treeCategoriesOf } from "../src/lib/categories/period-spend.ts";
import { availableBalance, dailyAllowance, dailyAllowanceFromReads, perDayDown } from "../src/lib/dashboard/daily-allowance.ts";

// #279: the Daily allowance card. One case per state of the approved mockup (its invented numbers), then the edges.

const TODAY = "2026-12-29";
const END = "2026-12-31";
const VND_RATE = { currencyCode: "VND", rate: "0.0062519537", effectiveOn: TODAY };
const yen = (amount) => `${amount < 0 ? "−" : ""}¥${Math.abs(amount).toLocaleString("en-US")}`;

let nextId = 0;
function account(currencyCode, balance, over = {}) {
  nextId += 1;
  return { id: `a${nextId}`, name: `Account ${nextId}`, accountKind: "bank", currencyCode, balance, status: "active", includeInAssets: true, ...over };
}
const yenAccounts = (...amounts) => amounts.map((amount) => account("JPY", String(amount)));
const spend = (resolved, missing = 0) => ({
  resolvedJpyTotal: String(resolved), resolvedTransactionCount: 5, unresolvedTransactionCount: missing, includedTransactionCount: 5 + missing, natives: [],
});

function show({ limit = 330000, spent = 280000, missing = 0, accounts, rates = [VND_RATE], today = TODAY, endOn = END }) {
  return dailyAllowance({
    budget: periodBudgetLeft({ monthlyLimitJpy: limit === null ? null : String(limit), expense: spend(spent, missing), entries: [] }),
    balance: availableBalance(accounts, rates, today),
    today,
    endOn,
  });
}
// The figure as one line: bound, amount, tone.
const line = (result) => (result.figure === null ? result.missing : `${result.figure.bound} ${result.figure.amount} ${result.figure.tone}`);
const sentence = (result) => (result.warning === null ? null : `${result.warning.tone}: ${result.warning.before}${result.warning.amount ?? ""}${result.warning.after}`);

const PLENTY = () => [...yenAccounts(620000, 372000, 48000), account("VND", "31990000")];
const LOW = () => yenAccounts(10000, 8000, 6000);
const BELOW = () => yenAccounts(10000, -25000, 3000);

test("normal: the budget left is divided, with no warning", () => {
  const result = show({ accounts: PLENTY() });
  assert.equal(result.daysLeft, 3);
  assert.equal(line(result), "exact ¥16,666 default");
  assert.equal(sentence(result), null);
  assert.deepEqual(result.budget, { used: true, bound: "exact", amount: "¥50,000", uncountedExpenses: 0 });
  assert.deepEqual(result.balance, { used: false, bound: "exact", amount: "¥1,240,000", excluded: [], unavailableCount: 0, stale: [] });
});

test("the balance is less than the budget left: the balance is divided, in apricot", () => {
  const result = show({ accounts: LOW() });
  assert.equal(line(result), "exact ¥8,000 apricot");
  assert.equal(sentence(result), "apricot: Balance is less than budget left, based on recorded balances");
  assert.equal(result.balance.used, true);
  assert.equal(result.budget.used, false);
});

test("a balance equal to the budget left gives no warning", () => {
  const result = show({ accounts: yenAccounts(50000) });
  assert.equal(line(result), "exact ¥16,666 default");
  assert.equal(result.budget.used, true);
  assert.equal(line(show({ accounts: yenAccounts(49999) })), "exact ¥16,666 apricot");
});

test("over budget, balance below zero, and both, are rose and name their cause", () => {
  const over = show({ limit: 265000, accounts: PLENTY() });
  assert.equal(line(over), "exact −¥5,000 rose");
  assert.equal(sentence(over), "rose: Over budget by ¥15,000");
  const below = show({ accounts: BELOW() });
  assert.equal(line(below), "exact −¥4,000 rose");
  assert.equal(sentence(below), "rose: Balance is below zero, based on recorded balances");
  const both = show({ limit: 265000, accounts: BELOW() });
  assert.equal(line(both), "exact −¥5,000 rose");
  assert.equal(sentence(both), "rose: Over budget by ¥15,000, and balance is below zero");
});

test("a budget left of exactly zero is a plain zero", () => {
  assert.equal(line(show({ limit: 280000, accounts: PLENTY() })), "exact ¥0 default");
  assert.equal(line(show({ accounts: yenAccounts(0) })), "exact ¥0 apricot");
});

test("no budget: the balance is divided, without a warning unless it is below zero", () => {
  const result = show({ limit: null, accounts: PLENTY() });
  assert.equal(line(result), "exact ¥413,333 default");
  assert.equal(result.budget, null);
  assert.equal(result.balance.used, true);
  assert.equal(line(show({ limit: null, accounts: BELOW() })), "exact −¥4,000 rose");
});

test("a ¥0 budget is a budget: any spending is over it", () => {
  const result = show({ limit: 0, accounts: PLENTY() });
  assert.equal(line(result), "exact −¥93,334 rose");
  assert.equal(sentence(result), "rose: Over budget by ¥280,000");
});

test("an account without a rate: a plain figure when the known balance covers the budget left, else at least", () => {
  const covered = show({ accounts: PLENTY(), rates: [] });
  assert.equal(line(covered), "exact ¥16,666 default");
  assert.deepEqual(covered.balance, { used: false, bound: "at_least", amount: "¥1,040,000", excluded: ["₫31,990,000"], unavailableCount: 0, stale: [] });
  const short = show({ accounts: [...LOW(), account("VND", "31990000")], rates: [] });
  assert.equal(line(short), "at_least ¥8,000 default");
  assert.equal(sentence(short), null);
});

test("an account without a rate and nothing known above zero: the budget left is the upper limit", () => {
  assert.equal(line(show({ accounts: [account("VND", "31990000")], rates: [] })), "at_most ¥16,666 default");
  assert.equal(line(show({ accounts: [...BELOW(), account("VND", "31990000")], rates: [] })), "at_most ¥16,666 default");
});

test("over budget stays certain when an account has no rate, and an uncertain balance is not called below zero", () => {
  const result = show({ limit: 265000, accounts: [account("VND", "31990000")], rates: [] });
  assert.equal(line(result), "exact −¥5,000 rose");
  assert.equal(sentence(result), "rose: Over budget by ¥15,000");
});

test("an expense without a rate: at most, and over budget by at least", () => {
  const result = show({ missing: 1, accounts: PLENTY() });
  assert.equal(line(result), "at_most ¥16,666 default");
  assert.deepEqual(result.budget, { used: true, bound: "at_most", amount: "¥50,000", uncountedExpenses: 1 });
  const over = show({ limit: 265000, missing: 1, accounts: PLENTY() });
  assert.equal(line(over), "at_most −¥5,000 rose");
  assert.equal(sentence(over), "rose: Over budget by at least ¥15,000");
});

test("an expense without a rate and a lower balance: at most, with no apricot because it is not certain", () => {
  const result = show({ missing: 1, accounts: LOW() });
  assert.equal(line(result), "at_most ¥8,000 default");
  assert.equal(sentence(result), null);
  assert.equal(line(show({ missing: 1, accounts: BELOW() })), "at_most −¥4,000 rose");
});

test("an expense and an account without a rate: the budget left is the upper limit", () => {
  assert.equal(line(show({ missing: 1, accounts: [...LOW(), account("VND", "31990000")], rates: [] })), "at_most ¥16,666 default");
});

test("an overdrawn account without a rate only lowers the balance", () => {
  const overdrawn = account("VND", "-31990000");
  assert.equal(line(show({ accounts: [...yenAccounts(620000), overdrawn], rates: [] })), "at_most ¥16,666 default");
  assert.equal(line(show({ accounts: [...LOW(), overdrawn], rates: [] })), "at_most ¥8,000 apricot");
  assert.equal(line(show({ limit: null, accounts: [...LOW(), overdrawn], rates: [] })), "at_most ¥8,000 default");
});

test("missing accounts in both directions make the balance unclear", () => {
  const mixed = [...LOW(), account("VND", "31990000"), account("USD", "-50.00")];
  const result = show({ accounts: mixed, rates: [] });
  assert.equal(line(result), "at_most ¥16,666 default");
  assert.equal(result.balance.amount, null);
  assert.equal(line(show({ limit: null, accounts: mixed, rates: [] })), "Rate missing");
});

test("nothing can be claimed: no budget and no converted account", () => {
  const result = show({ limit: null, accounts: [account("VND", "31990000")], rates: [] });
  assert.equal(line(result), "Rate missing");
  assert.equal(result.balance.amount, null);
  assert.equal(line(show({ limit: null, accounts: [...BELOW(), account("VND", "31990000")], rates: [] })), "Rate missing");
});

test("a balance that cannot be read is never counted as zero", () => {
  const unread = [...LOW(), account("JPY", null)];
  const result = show({ accounts: unread });
  assert.equal(line(result), "at_most ¥16,666 default");
  assert.equal(result.balance.amount, null);
  assert.equal(result.balance.unavailableCount, 1);
  assert.equal(line(show({ limit: null, accounts: unread })), "Balance unavailable");
});

test("an empty wallet without a rate changes nothing", () => {
  const result = show({ accounts: [...LOW(), account("VND", "0")], rates: [] });
  assert.equal(line(result), "exact ¥8,000 apricot");
  assert.deepEqual(result.balance.excluded, []);
  assert.equal(line(show({ limit: null, accounts: [account("VND", "0")], rates: [] })), "exact ¥0 default");
});

test("a rate older than 7 days counts and is marked", () => {
  const result = show({ accounts: PLENTY(), rates: [{ ...VND_RATE, effectiveOn: "2026-12-18" }] });
  assert.equal(line(result), "exact ¥16,666 default");
  assert.deepEqual(result.balance.stale, ["VND Dec 18 (stale rate)"]);
  assert.equal(result.balance.amount, "¥1,240,000");
  assert.deepEqual(show({ accounts: PLENTY(), rates: [{ ...VND_RATE, effectiveOn: "2026-12-22" }] }).balance.stale, []);
});

test("bank and cash accounts count, also outside net worth; investment, gold and archived accounts do not", () => {
  const result = show({
    limit: null,
    accounts: [
      account("JPY", "9000", { includeInAssets: false }),
      account("JPY", "3000", { accountKind: "cash" }),
      account("JPY", "1000000", { accountKind: "investment" }),
      account("JPY", "1000000", { accountKind: "gold" }),
      account("JPY", "1000000", { status: "archived" }),
    ],
  });
  assert.equal(result.balance.amount, "¥12,000");
  assert.equal(line(result), "exact ¥4,000 default");
});

test("no bank or cash account", () => {
  assert.deepEqual(show({ accounts: [account("JPY", "1000000", { accountKind: "investment" })] }), { kind: "no_account", daysLeft: 3 });
});

test("the first day counts every day of the period, the last day counts one", () => {
  const first = show({ spent: 0, accounts: PLENTY(), today: "2027-01-01", endOn: "2027-01-31" });
  assert.equal(first.daysLeft, 31);
  assert.equal(line(first), "exact ¥10,645 default");
  const last = show({ accounts: PLENTY(), today: END });
  assert.equal(last.daysLeft, 1);
  assert.equal(line(last), "exact ¥50,000 default");
});

test("the days follow the period's own end, also one moved to the previous business day", () => {
  // The next period starts on Friday 23 July because 25 July 2027 is a Sunday, so this one ends on Thursday 22 July.
  assert.equal(show({ accounts: PLENTY(), today: "2027-07-20", endOn: "2027-07-22" }).daysLeft, 3);
  assert.deepEqual(show({ accounts: PLENTY(), today: "2027-07-23", endOn: "2027-07-22" }), { kind: "unavailable" });
});

test("the division always rounds down, also below zero, and stays exact for large amounts", () => {
  assert.equal(perDayDown(BigInt(50000), 3), BigInt(16666));
  assert.equal(perDayDown(BigInt(-280000), 3), BigInt(-93334));
  assert.equal(perDayDown(BigInt(-15000), 3), BigInt(-5000));
  assert.equal(perDayDown(BigInt(-1), 31), BigInt(-1));
  assert.equal(perDayDown(BigInt("90071992547409931"), 2), BigInt("45035996273704965"));
});

// ---- One budget left for Categories and this card ----

const ID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const category = (id, parentId = null, over = {}) => ({ id: ID(id), name: `Category ${id}`, kind: "expense", parentId: parentId === null ? null : ID(parentId), archivedAt: null, ...over });
function rollupRow(id, over = {}) {
  return {
    categoryId: ID(id), parentCategoryId: null, categoryName: `Category ${id}`, parentCategoryName: null, isArchived: false, nativeTotals: [],
    includedTransactionCount: 1, resolvedTotalJpy: "0", resolvedTransactionCount: 1, unresolvedTransactionCount: 0,
    ownBudgetJpy: null, budgetInEffectJpy: null, budgetSource: null, budgetIsCustom: false, defaultBudgetJpy: null, asOf: "2026-12-29T00:00:00Z", ...over,
  };
}
function totalRow(monthStart, kind, resolved, over = {}) {
  return {
    monthStart, kind, currencyCode: "JPY", totalAmount: String(resolved), transactionCount: 1, resolvedJpyTotal: String(resolved), resolvedTransactionCount: 1,
    unresolvedTransactionCount: 0, includedTransactionCount: 1, coverageStatus: "fully_tracked", comparableToPrevious: true, asOf: "2026-12-29T00:00:00Z", ...over,
  };
}
const KEY = "2026-12-01";
// Several periods at once, as the Dashboard reads them; the Categories page reads one.
const TOTALS = [totalRow("2026-11-01", "expense", 999999), totalRow(KEY, "income", 400000), totalRow(KEY, "expense", 64000)];
const CATEGORIES = [category(1), category(2, 1), category(3), category(4), category(5, null, { archivedAt: "2026-12-10T00:00:00Z" })];
// Category 1 has no budget of its own: 40,000 is its subcategory's. Category 4 has none at all, so its 9,000 is outside.
const ROLLUP = [
  rollupRow(1, { resolvedTotalJpy: "25000", budgetInEffectJpy: "40000", budgetSource: "subcategories" }),
  rollupRow(2, { parentCategoryId: ID(1), parentCategoryName: "Category 1", resolvedTotalJpy: "20000", ownBudgetJpy: "40000", budgetInEffectJpy: "40000", budgetSource: "own" }),
  rollupRow(3, { resolvedTotalJpy: "30000", ownBudgetJpy: "20000", budgetInEffectJpy: "20000", budgetSource: "own" }),
  rollupRow(4, { resolvedTotalJpy: "9000" }),
];

// What the Categories page's third card says, and what this card says, from the same reads.
function both({ limit = null, rollup = ROLLUP, totals = TOTALS }) {
  const entries = periodSummaryEntries(treeCategoriesOf(CATEGORIES), rollup);
  const counts = budgetTotals(entries);
  const page = limit === null
    ? budgetSummaryModel(entries)
    : monthlyBudgetSummaryModel({
      monthlyLimitJpy: limit, categoryBudgetsJpy: counts.sumJpy, budgetedCount: counts.budgetedCount, budgetableCount: counts.budgetableCount,
      expense: periodExpenseSpend(totals, KEY), coverage: null, health: healthCounts(entries),
    });
  const card = dailyAllowanceFromReads({
    period: { periodKey: KEY, startOn: KEY, endOn: END }, today: TODAY, monthlyBudget: { ok: true, value: limit === null ? null : { limitJpy: limit } },
    totals, rollup, categories: CATEGORIES, accounts: yenAccounts(5000000), rates: [],
  });
  return { page: `${page.remaining.label} ${page.remaining.value}`, card: card.budget?.amount ?? null, result: card };
}

test("Categories and the card give the same budget left", () => {
  // No overall budget: 60,000 of category budgets minus the 55,000 spent in them; a parent without a budget counts its subcategories'.
  assert.deepEqual([both({}).page, both({}).card], ["Remaining ¥5,000", "¥5,000"]);
  // An overall budget covers every expense, 64,000, of this period only.
  assert.deepEqual([both({ limit: "100000" }).page, both({ limit: "100000" }).card], ["Remaining ¥36,000", "¥36,000"]);
  assert.deepEqual([both({ limit: "60000" }).page, both({ limit: "60000" }).card], ["Over budget ¥4,000", "−¥4,000"]);
  assert.deepEqual([both({ limit: "0" }).page, both({ limit: "0" }).card], ["Over budget ¥64,000", "−¥64,000"]);
  const zero = [rollupRow(3, { resolvedTotalJpy: "30000", ownBudgetJpy: "0", budgetInEffectJpy: "0", budgetSource: "own" })];
  assert.deepEqual([both({ rollup: zero }).page, both({ rollup: zero }).card], ["Over budget ¥30,000", "−¥30,000"]);
  // Budgets only outside: nothing is budgeted, so both say so.
  const none = [rollupRow(4, { resolvedTotalJpy: "9000" })];
  assert.deepEqual([both({ rollup: none }).page, both({ rollup: none }).result.budget], ["Remaining —", null]);
  // An archived category keeps its budget and spending for the period: 5,000 + (10,000 - 2,000).
  const archived = [...ROLLUP, rollupRow(5, { isArchived: true, resolvedTotalJpy: "2000", ownBudgetJpy: "10000", budgetInEffectJpy: "10000", budgetSource: "own" })];
  assert.deepEqual([both({ rollup: archived }).page, both({ rollup: archived }).card], ["Remaining ¥13,000", "¥13,000"]);
});

test("with a missing rate Categories shows a dash and the card an upper limit", () => {
  const rollup = [rollupRow(3, { resolvedTotalJpy: "12000", ownBudgetJpy: "20000", budgetInEffectJpy: "20000", budgetSource: "own", includedTransactionCount: 2, unresolvedTransactionCount: 1 })];
  const result = both({ rollup });
  assert.equal(result.page, "Remaining —");
  assert.deepEqual(result.result.budget, { used: true, bound: "at_most", amount: "¥8,000", uncountedExpenses: 1 });
});

test("counts that do not add up give no figure", () => {
  assert.deepEqual(budgetLeft("1000", { resolvedJpyTotal: "10", resolvedTransactionCount: 1, unresolvedTransactionCount: 0, includedTransactionCount: 2 }), { kind: "unavailable" });
});

test("a read that failed makes the card unavailable, only when it needs that read", () => {
  const reads = {
    period: { periodKey: KEY, startOn: KEY, endOn: END }, today: TODAY, monthlyBudget: { ok: true, value: { limitJpy: "100000" } },
    totals: TOTALS, rollup: ROLLUP, categories: CATEGORIES, accounts: yenAccounts(5000000), rates: [],
  };
  assert.equal(dailyAllowanceFromReads(reads).kind, "ready");
  for (const missing of [{ totals: null }, { rollup: null }, { categories: null }, { accounts: null }, { monthlyBudget: null }, { monthlyBudget: { ok: false } }]) {
    assert.deepEqual(dailyAllowanceFromReads({ ...reads, ...missing }), { kind: "unavailable" }, JSON.stringify(missing).slice(0, 40));
  }
  assert.equal(dailyAllowanceFromReads({ ...reads, monthlyBudget: { ok: true, value: null }, totals: null }).budget.amount, "¥5,000");
  // A malformed amount is this card's problem, never the page's.
  assert.deepEqual(dailyAllowanceFromReads({ ...reads, monthlyBudget: { ok: true, value: { limitJpy: "abc" } } }), { kind: "unavailable" });
});

test("the period without any expense leaves the whole budget", () => {
  const result = both({ limit: "330000", totals: [TOTALS[0]] });
  assert.equal(result.card, yen(330000));
});

test("later expenses are passed on and never change the figure (#282)", () => {
  const reads = {
    period: { periodKey: KEY, startOn: KEY, endOn: END }, today: TODAY, monthlyBudget: { ok: true, value: { limitJpy: "100000" } },
    totals: TOTALS, rollup: ROLLUP, categories: CATEGORIES, accounts: yenAccounts(5000000), rates: [],
  };
  const none = dailyAllowanceFromReads({ ...reads, laterExpenses: [] });
  const some = dailyAllowanceFromReads({ ...reads, laterExpenses: ["¥42,000", "₫3,200,000"] });
  // A read that failed is null: the line says so and the card keeps its figure.
  const failed = dailyAllowanceFromReads({ ...reads, laterExpenses: null });
  assert.deepEqual([none.laterExpenses, some.laterExpenses, failed.laterExpenses], [[], ["¥42,000", "₫3,200,000"], null]);
  for (const result of [some, failed]) assert.deepEqual({ ...result, laterExpenses: [] }, none);
  assert.equal(none.kind, "ready");
});
