import assert from "node:assert/strict";
import test from "node:test";
import { budgetLeft, budgetSummaryModel, budgetTotals, monthlyBudgetSummaryModel, periodBudgetLeft } from "../src/lib/categories/figures.ts";
import { healthCounts } from "../src/lib/categories/health.ts";
import { budgetCoverage, periodExpenseSpend, periodSummaryEntries, treeCategoriesOf } from "../src/lib/categories/period-spend.ts";
import { chooseAllowanceAccounts, dailyAllowance, dailyAllowanceFromReads, perDayDown } from "../src/lib/dashboard/daily-allowance.ts";

// #279: the Daily allowance card. One case per state of the approved mockup (its invented numbers), then the edges.
// #296: the accounts ticked for Available balance, and the expenses dated later in the period, set aside at once.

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
const named = (id, name, currencyCode, balance, over = {}) => ({ id, name, accountKind: "bank", currencyCode, balance, status: "active", includeInAssets: true, ...over });
// The approved mockup's accounts: Main bank, Wallet, Travel fund in yen and Dong account in dong.
const WORLD = () => [named("main", "Main bank", "JPY", "372000"), named("wallet", "Wallet", "JPY", "48000"), named("travel", "Travel fund", "JPY", "620000"), named("dong", "Dong account", "VND", "31990000")];
const spend = (resolved, missing = 0) => ({
  resolvedJpyTotal: String(resolved), resolvedTransactionCount: 5, unresolvedTransactionCount: missing, includedTransactionCount: 5 + missing, natives: [],
});
// A later expense, as the database reads it: a card purchase has no account, an uncategorised expense has no category.
const later = (amount, currencyCode = "JPY", { categoryId = null, accountId = null } = {}) => ({ amount, currencyCode, categoryId, accountId });
const plain = (amount) => ({ amount, estimated: false });

// The card from its inputs: a budget left (null: no overall budget), the accounts, and the later expenses.
function run({ budget, accounts, ticked = [], rates = [VND_RATE], today = TODAY, endOn = END, laterExpenses, lowersBudget }) {
  return dailyAllowance({ budget, accounts, ticked: new Set(ticked), rates, today, endOn, laterExpenses, lowersBudget });
}
const BUDGET = (jpy) => ({ kind: "exact", jpy: BigInt(jpy) });
function show({ limit = 330000, spent = 280000, missing = 0, accounts, ticked, rates, today, endOn, laterExpenses, lowersBudget }) {
  return run({
    budget: periodBudgetLeft({ monthlyLimitJpy: limit === null ? null : String(limit), expense: spend(spent, missing), entries: [] }),
    accounts, ticked, rates, today, endOn, laterExpenses, lowersBudget,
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
  assert.deepEqual(result.budget, { used: true, bound: "exact", amount: "¥50,000", uncountedExpenses: 0, stale: [] });
  assert.deepEqual(result.balance, { used: false, bound: "exact", amount: "¥1,240,000", excluded: [], unavailableCount: 0, stale: [], pickedCount: null, fellBack: false });
  assert.deepEqual(result.laterExpenses, { kind: "none" });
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
  assert.deepEqual(covered.balance, { used: false, bound: "at_least", amount: "¥1,040,000", excluded: ["₫31,990,000"], unavailableCount: 0, stale: [], pickedCount: null, fellBack: false });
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
  assert.deepEqual(result.budget, { used: true, bound: "at_most", amount: "¥50,000", uncountedExpenses: 1, stale: [] });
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
  const last = show({ accounts: PLENTY(), today: END, laterExpenses: [] });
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

// ---- #296: the accounts ticked for Available balance ----

test("no tick counts every active bank and cash account; a new account joins it", () => {
  const result = show({ accounts: [...WORLD(), named("extra", "Extra", "JPY", "1000000")] });
  assert.equal(result.balance.amount, "¥2,240,000");
  assert.deepEqual([result.balance.pickedCount, result.balance.fellBack], [null, false]);
});

test("ticked accounts count alone, and a new account does not join them", () => {
  const result = show({ accounts: [...WORLD(), named("extra", "Extra", "JPY", "1000000")], ticked: ["main", "wallet"] });
  assert.equal(result.balance.amount, "¥420,000");
  assert.deepEqual([result.balance.pickedCount, result.balance.fellBack], [2, false]);
});

test("a ticked archived account does not count; some active ticks still count alone", () => {
  const accounts = [...WORLD(), named("old", "Old bank", "JPY", "500000", { status: "archived" })];
  const some = show({ accounts, ticked: ["main", "old"] });
  assert.equal(some.balance.amount, "¥372,000");
  assert.deepEqual([some.balance.pickedCount, some.balance.fellBack], [1, false]);
  const all = show({ accounts, ticked: ["old"] });
  assert.equal(all.balance.amount, "¥1,240,000");
  assert.deepEqual([all.balance.pickedCount, all.balance.fellBack], [null, true]);
});

test("a ticked investment never counts", () => {
  const accounts = [...WORLD(), named("inv", "Fund", "JPY", "1000000", { accountKind: "investment" })];
  const only = show({ accounts, ticked: ["inv"] });
  assert.equal(only.balance.amount, "¥1,240,000");
  assert.deepEqual([only.balance.pickedCount, only.balance.fellBack], [null, true]);
  const mixed = show({ accounts, ticked: ["inv", "main"] });
  assert.equal(mixed.balance.amount, "¥372,000");
  assert.deepEqual([mixed.balance.pickedCount, mixed.balance.fellBack], [1, false]);
});

test("chooseAllowanceAccounts: the picked accounts, or every active one when none is picked", () => {
  const accounts = [...WORLD(), named("old", "Old bank", "JPY", "1", { status: "archived" }), named("inv", "Fund", "JPY", "1", { accountKind: "investment" })];
  assert.deepEqual(chooseAllowanceAccounts(accounts, new Set(["wallet"])).accounts.map((item) => item.id), ["wallet"]);
  assert.deepEqual(chooseAllowanceAccounts(accounts, new Set()), { accounts: accounts.slice(0, 4), pickedCount: null, fellBack: false });
  assert.deepEqual(chooseAllowanceAccounts(accounts, new Set(["old", "inv"])), { accounts: accounts.slice(0, 4), pickedCount: null, fellBack: true });
});

// ---- #296: the expenses dated later, set aside from the card at once ----

test("¥20,000 from Main bank is set aside: the budget and the balance both drop", () => {
  const result = show({ accounts: WORLD(), laterExpenses: [later("20000", "JPY", { accountId: "main" })] });
  assert.equal(result.budget.amount, "¥30,000");
  assert.equal(result.balance.amount, "¥1,220,000");
  assert.equal(line(result), "exact ¥10,000 default");
  assert.deepEqual(result.laterExpenses, { kind: "set_aside", total: [plain("¥20,000")], fromBalance: "all" });
});

test("plus ₫800,000 from Dong account: the estimate is marked, and both are from the balance", () => {
  const result = show({
    accounts: WORLD(),
    laterExpenses: [later("20000", "JPY", { accountId: "main" }), later("800000", "VND", { accountId: "dong" })],
  });
  assert.equal(result.budget.amount, "¥24,998");
  assert.equal(line(result), "exact ¥8,332 default");
  assert.deepEqual(result.laterExpenses, {
    kind: "set_aside",
    total: [{ amount: "¥20,000", estimated: false }, { amount: "₫800,000", estimated: true }],
    fromBalance: "all",
  });
});

test("¥14,000 from Main bank and ¥6,000 on the card: only the bank part comes from the balance", () => {
  const result = show({
    accounts: WORLD(),
    laterExpenses: [later("14000", "JPY", { accountId: "main" }), later("6000")],
  });
  assert.equal(result.budget.amount, "¥30,000");
  assert.equal(result.balance.amount, "¥1,226,000");
  assert.deepEqual(result.laterExpenses, { kind: "set_aside", total: [plain("¥20,000")], fromBalance: [plain("¥14,000")] });
});

test("¥6,000 on the card only: the budget drops, the balance does not", () => {
  const result = show({ accounts: WORLD(), laterExpenses: [later("6000")] });
  assert.equal(result.budget.amount, "¥44,000");
  assert.equal(result.balance.amount, "¥1,240,000");
  assert.deepEqual(result.laterExpenses, { kind: "set_aside", total: [plain("¥6,000")], fromBalance: "none" });
});

test("an expense from an account that is not ticked lowers only the budget", () => {
  const result = show({ accounts: WORLD(), ticked: ["main", "wallet"], laterExpenses: [later("20000", "JPY", { accountId: "travel" })] });
  assert.equal(result.balance.amount, "¥420,000");
  assert.equal(result.budget.amount, "¥30,000");
  assert.deepEqual(result.laterExpenses, { kind: "set_aside", total: [plain("¥20,000")], fromBalance: "none" });
});

test("a ticked account at ¥18,000 and ¥6,000 gives the recorded-balances apricot text", () => {
  const accounts = [named("main", "Main bank", "JPY", "18000"), named("wallet", "Wallet", "JPY", "6000")];
  const result = show({ accounts, ticked: ["main", "wallet"] });
  assert.equal(line(result), "exact ¥8,000 apricot");
  assert.equal(sentence(result), "apricot: Balance is less than budget left, based on recorded balances");
});

test("a balance that was below the budget before a later expense keeps the recorded-balances text", () => {
  const accounts = [named("main", "Main bank", "JPY", "18000"), named("wallet", "Wallet", "JPY", "6000")];
  const result = show({ accounts, ticked: ["main", "wallet"], laterExpenses: [later("5000", "JPY", { accountId: "wallet" })] });
  assert.equal(line(result), "exact ¥6,333 apricot");
  assert.equal(sentence(result), "apricot: Balance is less than budget left, based on recorded balances");
});

test("an apricot caused only by a later expense says so", () => {
  // An expense from a counted account lowers the budget by the same amount, so only one that lowers the balance and not the budget
  // (an unbudgeted category) can turn a balance that covers the budget into one that does not.
  const result = show({
    accounts: [named("main", "Main bank", "JPY", "60000")],
    ticked: ["main"],
    laterExpenses: [later("20000", "JPY", { accountId: "main" })],
    lowersBudget: () => false,
  });
  assert.equal(result.budget.amount, "¥50,000");
  assert.equal(line(result), "exact ¥13,333 apricot");
  assert.equal(sentence(result), "apricot: Balance is less than budget left after expenses later this period");
});

test("a balance below zero from a later expense is named as such, and a recorded one keeps its text", () => {
  const accounts = [named("main", "Main bank", "JPY", "18000"), named("wallet", "Wallet", "JPY", "6000")];
  const result = show({ accounts, ticked: ["main", "wallet"], laterExpenses: [later("30000", "JPY", { accountId: "main" })] });
  assert.equal(result.balance.amount, "−¥6,000");
  assert.equal(line(result), "exact −¥2,000 rose");
  assert.equal(sentence(result), "rose: Balance is below zero after expenses later this period");
  assert.equal(sentence(show({ accounts: BELOW() })), "rose: Balance is below zero, based on recorded balances");
});

test("a later expense that takes the budget below zero is over budget, with the later-expenses tail", () => {
  const result = show({ accounts: WORLD(), laterExpenses: [later("62000", "JPY", { accountId: "main" })] });
  assert.equal(result.budget.amount, "−¥12,000");
  assert.equal(line(result), "exact −¥4,000 rose");
  assert.equal(sentence(result), "rose: Over budget by ¥12,000 after expenses later this period");
});

test("both crossing zero: the later tail is on the whole sentence", () => {
  const accounts = [named("main", "Main bank", "JPY", "18000"), named("wallet", "Wallet", "JPY", "6000")];
  const result = show({ accounts, ticked: ["main", "wallet"], laterExpenses: [later("62000", "JPY", { accountId: "main" })] });
  assert.equal(line(result), "exact −¥12,667 rose");
  assert.equal(sentence(result), "rose: Over budget by ¥12,000, and balance is below zero after expenses later this period");
});

test("already over budget before, the balance crossing zero only later gets no tail", () => {
  const accounts = [named("main", "Main bank", "JPY", "18000"), named("wallet", "Wallet", "JPY", "6000")];
  const result = show({ limit: 265000, accounts, ticked: ["main", "wallet"], laterExpenses: [later("30000", "JPY", { accountId: "main" })] });
  assert.equal(line(result), "exact −¥15,000 rose");
  assert.equal(sentence(result), "rose: Over budget by ¥45,000, and balance is below zero");
});

test("exactly to zero is not rose", () => {
  assert.equal(line(show({ accounts: PLENTY(), laterExpenses: [later("50000")] })), "exact ¥0 default");
  const result = show({ accounts: [named("main", "Main bank", "JPY", "20000")], ticked: ["main"], laterExpenses: [later("20000", "JPY", { accountId: "main" })] });
  assert.notEqual(result.figure.tone, "rose");
});

test("no overall budget: an expense from a ticked account lowers the balance, and a card purchase is not named", () => {
  const result = show({ limit: null, accounts: WORLD(), ticked: ["main", "wallet"], laterExpenses: [later("20000", "JPY", { accountId: "main" })] });
  assert.equal(result.balance.amount, "¥400,000");
  assert.equal(line(result), "exact ¥133,333 default");
  assert.deepEqual(result.laterExpenses, { kind: "set_aside", total: [plain("¥20,000")], fromBalance: "all" });
  assert.deepEqual(show({ limit: null, accounts: WORLD(), laterExpenses: [later("6000")] }).laterExpenses, { kind: "none" });
});

// The categories of the Categories tests below: 1 has no budget of its own (its subcategory 2 has), 3 has one, 4 has none.
const ID = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const category = (id, parentId = null, over = {}) => ({ id: ID(id), name: `Category ${id}`, kind: "expense", parentId: parentId === null ? null : ID(parentId), archivedAt: null, ...over });
function rollupRow(id, over = {}) {
  return {
    categoryId: ID(id), parentCategoryId: null, categoryName: `Category ${id}`, parentCategoryName: null, isArchived: false, nativeTotals: [],
    includedTransactionCount: 1, resolvedTotalJpy: "0", resolvedTransactionCount: 1, unresolvedTransactionCount: 0,
    ownBudgetJpy: null, budgetInEffectJpy: null, budgetSource: null, budgetIsCustom: false, defaultBudgetJpy: null, asOf: "2026-12-29T00:00:00Z", ...over,
  };
}
const CATEGORIES = [category(1), category(2, 1), category(3), category(4), category(5, null, { archivedAt: "2026-12-10T00:00:00Z" })];
const ROLLUP = [
  rollupRow(1, { resolvedTotalJpy: "25000", budgetInEffectJpy: "40000", budgetSource: "subcategories" }),
  rollupRow(2, { parentCategoryId: ID(1), parentCategoryName: "Category 1", resolvedTotalJpy: "20000", ownBudgetJpy: "40000", budgetInEffectJpy: "40000", budgetSource: "own" }),
  rollupRow(3, { resolvedTotalJpy: "30000", ownBudgetJpy: "20000", budgetInEffectJpy: "20000", budgetSource: "own" }),
  rollupRow(4, { resolvedTotalJpy: "9000" }),
];
const noOverall = () => budgetCoverage({ monthlyLimitJpy: null, categories: treeCategoriesOf(CATEGORIES), rollup: ROLLUP });

test("without an overall budget an expense lowers the budget only in a budgeted category or its subcategories", () => {
  const coverage = noOverall();
  assert.deepEqual([coverage(ID(1)), coverage(ID(2)), coverage(ID(3)), coverage(ID(4)), coverage(ID(5)), coverage(null), coverage(ID(9))], [true, true, true, false, false, false, false]);
  assert.equal(budgetCoverage({ monthlyLimitJpy: "100000", categories: treeCategoriesOf(CATEGORIES), rollup: ROLLUP })(null), true);
});

test("an expense in an unbudgeted category lowers only the balance", () => {
  const result = run({ budget: BUDGET(50000), accounts: WORLD(), ticked: [], lowersBudget: noOverall(), laterExpenses: [later("9000", "JPY", { categoryId: ID(4), accountId: "main" })] });
  assert.equal(result.budget.amount, "¥50,000");
  assert.equal(result.balance.amount, "¥1,231,000");
  assert.deepEqual(result.laterExpenses, { kind: "set_aside", total: [plain("¥9,000")], fromBalance: "all" });
});

test("an expense in a subcategory of a budgeted parent lowers the budget", () => {
  const result = run({ budget: BUDGET(50000), accounts: WORLD(), lowersBudget: noOverall(), laterExpenses: [later("5000", "JPY", { categoryId: ID(2) })] });
  assert.equal(result.budget.amount, "¥45,000");
  assert.deepEqual(result.laterExpenses, { kind: "set_aside", total: [plain("¥5,000")], fromBalance: "none" });
});

test("an unbudgeted card purchase is not named", () => {
  const result = run({ budget: BUDGET(50000), accounts: WORLD(), lowersBudget: noOverall(), laterExpenses: [later("3000", "JPY", { categoryId: ID(4) })] });
  assert.equal(result.budget.amount, "¥50,000");
  assert.deepEqual(result.laterExpenses, { kind: "none" });
});

test("a later foreign expense with no rate: the budget is an upper limit, and the expense is not named", () => {
  const accounts = [named("main", "Main bank", "JPY", "372000"), named("wallet", "Wallet", "JPY", "48000"), named("travel", "Travel fund", "JPY", "620000")];
  const result = show({ accounts, rates: [], laterExpenses: [later("800000", "VND")] });
  assert.equal(result.budget.bound, "at_most");
  assert.equal(result.budget.uncountedExpenses, 1);
  assert.equal(result.budget.amount, "¥50,000");
  assert.equal(line(result), "at_most ¥16,666 default");
  assert.deepEqual(result.laterExpenses, { kind: "none" });
});

test("a later foreign expense at a stale rate: the budget says so, once per currency", () => {
  const staleRate = { ...VND_RATE, effectiveOn: "2026-12-18" };
  const result = show({ accounts: WORLD().slice(0, 3), rates: [staleRate], laterExpenses: [later("800000", "VND")] });
  assert.equal(result.budget.amount, "¥44,998");
  assert.deepEqual(result.budget.stale, ["VND Dec 18 (stale rate)"]);
  assert.deepEqual(result.balance.stale, []);
  // The same currency in a counted account is marked in the balance only.
  const counted = show({ accounts: WORLD(), rates: [staleRate], laterExpenses: [later("800000", "VND", { accountId: "dong" })] });
  assert.deepEqual(counted.balance.stale, ["VND Dec 18 (stale rate)"]);
  assert.deepEqual(counted.budget.stale, []);
});

test("a later expense is subtracted in its own currency before it is converted", () => {
  // 1,000 dong less 100 dong is 900 dong, which is ¥6. Converting each amount first would give ¥6 less ¥1, which is ¥5.
  const result = show({ accounts: [named("dong", "Dong account", "VND", "1000")], laterExpenses: [later("100", "VND", { accountId: "dong" })] });
  assert.equal(result.balance.amount, "¥6");
  assert.equal(result.budget.amount, "¥49,999");
});

test("a failed read of the later expenses: every figure is an upper limit, and nothing is set aside", () => {
  const result = show({ accounts: WORLD(), laterExpenses: null });
  assert.equal(line(result), "at_most ¥16,666 default");
  assert.deepEqual([result.budget.bound, result.budget.uncountedExpenses, result.balance.bound], ["at_most", 0, "at_most"]);
  assert.equal(sentence(result), null);
  assert.deepEqual(result.laterExpenses, { kind: "failed" });
});

test("a failed read with only a recorded balance below the budget: at most, and no apricot", () => {
  assert.equal(line(show({ accounts: LOW(), laterExpenses: null })), "at_most ¥8,000 default");
});

test("a failed read with no overall budget: the balance is an upper limit", () => {
  assert.equal(line(show({ limit: null, accounts: WORLD(), laterExpenses: null })), "at_most ¥413,333 default");
});

test("a failed read with an account without a rate: the balance stays unclear, the budget is the upper limit", () => {
  assert.equal(line(show({ accounts: PLENTY(), rates: [], laterExpenses: null })), "at_most ¥16,666 default");
});

test("the wide case: large amounts, some from accounts not ticked, and a card purchase", () => {
  const accounts = [named("main", "Main bank", "JPY", "128450000"), named("wallet", "Wallet", "JPY", "48000"), named("dong", "Dong account", "VND", "31990000")];
  const result = show({
    accounts,
    ticked: ["main", "wallet"],
    laterExpenses: [later("12800000", "JPY", { accountId: "main" }), later("1284500000", "VND", { accountId: "dong" }), later("1600000")],
  });
  assert.equal(result.budget.amount, "−¥22,380,635");
  assert.equal(line(result), "exact −¥7,460,212 rose");
  assert.equal(result.balance.amount, "¥115,698,000");
  assert.deepEqual(result.laterExpenses, {
    kind: "set_aside",
    total: [plain("¥14,400,000"), { amount: "₫1,284,500,000", estimated: true }],
    fromBalance: [plain("¥12,800,000")],
  });
});

test("a later expense with no overall budget leaves no budget line and no budget warning", () => {
  const result = show({ limit: null, accounts: WORLD(), laterExpenses: [later("20000", "JPY", { accountId: "main" })] });
  assert.equal(result.budget, null);
  assert.equal(result.balance.amount, "¥1,220,000");
  assert.equal(line(result), "exact ¥406,666 default");
});

// ---- One budget left for Categories and this card ----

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
    totals, rollup, categories: CATEGORIES, accounts: yenAccounts(5000000), rates: [], ticked: new Set(), laterExpenses: [],
  });
  return { page: `${page.remaining.label} ${page.remaining.value}`, card: card.budget?.amount ?? null, result: card };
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
  assert.deepEqual(result.result.budget, { used: true, bound: "at_most", amount: "¥8,000", uncountedExpenses: 1, stale: [] });
});

test("counts that do not add up give no figure", () => {
  assert.deepEqual(budgetLeft("1000", { resolvedJpyTotal: "10", resolvedTransactionCount: 1, unresolvedTransactionCount: 0, includedTransactionCount: 2 }), { kind: "unavailable" });
});

test("a read that failed makes the card unavailable, only when it needs that read", () => {
  const reads = {
    period: { periodKey: KEY, startOn: KEY, endOn: END }, today: TODAY, monthlyBudget: { ok: true, value: { limitJpy: "100000" } },
    totals: TOTALS, rollup: ROLLUP, categories: CATEGORIES, accounts: yenAccounts(5000000), rates: [], ticked: new Set(), laterExpenses: [],
  };
  assert.equal(dailyAllowanceFromReads(reads).kind, "ready");
  for (const missing of [{ totals: null }, { rollup: null }, { categories: null }, { accounts: null }, { monthlyBudget: null }, { monthlyBudget: { ok: false } }, { ticked: null }]) {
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

test("later expenses are set aside in the card, and a failed read gives an upper limit (#296)", () => {
  const reads = {
    period: { periodKey: KEY, startOn: KEY, endOn: END }, today: TODAY, monthlyBudget: { ok: true, value: { limitJpy: "100000" } },
    totals: TOTALS, rollup: ROLLUP, categories: CATEGORIES, accounts: yenAccounts(5000000), rates: [], ticked: new Set(),
  };
  const none = dailyAllowanceFromReads({ ...reads, laterExpenses: [] });
  const some = dailyAllowanceFromReads({ ...reads, laterExpenses: [later("42000")] });
  // The budget left is 36,000 and the card's figure is 12,000 a day; 42,000 later takes it below zero.
  assert.equal(none.figure.amount, "¥12,000");
  assert.deepEqual(some.figure, { bound: "exact", amount: "−¥2,000", tone: "rose" });
  assert.deepEqual(some.laterExpenses, { kind: "set_aside", total: [plain("¥42,000")], fromBalance: "none" });
  const failed = dailyAllowanceFromReads({ ...reads, laterExpenses: null });
  assert.deepEqual([failed.laterExpenses, failed.budget.bound, failed.figure], [{ kind: "failed" }, "at_most", { bound: "at_most", amount: "¥12,000", tone: "default" }]);
});
