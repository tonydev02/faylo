import assert from "node:assert/strict";
import test from "node:test";
import { LATER_EXPENSES_PAGE_SIZE, laterExpenseAmounts, parseLaterExpense, readLaterExpenses } from "../src/lib/dashboard/later-expenses.ts";

// #282, #296: the expenses dated after today and up to the period's last day. Each row is read as the database returns it;
// the amounts are summed per currency for the Daily allowance card.
const row = (amount, currency = "JPY", over = {}) => ({ amount, currency_code: currency, category_id: null, account_entries: [], ...over });
const expense = (amount, currencyCode = "JPY", categoryId = null, accountId = null) => ({ amount, currencyCode, categoryId, accountId });
const CATEGORY = "00000000-0000-4000-8000-000000000007";
const ACCOUNT = "00000000-0000-4000-8000-000000000008";

// A database that holds these rows, gives at most `cap` a page and records what was asked.
function database(rows, { cap = LATER_EXPENSES_PAGE_SIZE, total = rows.length, broken = () => false } = {}) {
  const asked = [];
  const readPage = async (range) => {
    asked.push(range);
    if (broken(range)) return null;
    return { rows: rows.slice(range.from, Math.min(range.to + 1, range.from + cap)), total };
  };
  return { asked, readPage };
}
const read = (source, today = "2026-12-29", endOn = "2026-12-31") => readLaterExpenses({ today, endOn, readPage: source.readPage });

test("a database row is read into an expense, with its category and its account", () => {
  assert.deepEqual(parseLaterExpense(row("20000")), expense("20000"));
  assert.deepEqual(
    parseLaterExpense(row("4.50", "USD", { category_id: CATEGORY, account_entries: [{ account_id: ACCOUNT }] })),
    expense("4.50", "USD", CATEGORY, ACCOUNT),
  );
});

test("a row that is not a well-formed expense throws", () => {
  for (const malformed of [
    null,
    row("abc"),
    row(null, null),
    { amount: 5, currency_code: "JPY", category_id: null, account_entries: [] },
    row("1", "JPY", { category_id: 5 }),
    row("1", "JPY", { account_entries: undefined }),
    row("1", "JPY", { account_entries: { account_id: ACCOUNT } }),
    row("1", "JPY", { account_entries: [{ account_id: ACCOUNT }, { account_id: ACCOUNT }] }),
    row("1", "JPY", { account_entries: [{ account_id: 7 }] }),
  ]) {
    assert.throws(() => parseLaterExpense(malformed), undefined, JSON.stringify(malformed));
  }
});

test("one small page is one read, from the day after today through the last day", async () => {
  const source = database([row("30000"), row("12000")]);
  assert.deepEqual(await read(source), [expense("30000"), expense("12000")]);
  assert.deepEqual(source.asked, [{ after: "2026-12-29", through: "2026-12-31", from: 0, to: 999 }]);
});

test("nothing dated later gives no expense", async () => {
  assert.deepEqual(await read(database([])), []);
});

test("on the last day there is no later day, so nothing is read", async () => {
  const source = database([row("1")]);
  assert.deepEqual(await read(source, "2026-12-31"), []);
  assert.deepEqual(source.asked, []);
});

test("every row counts when there are more than one page", async () => {
  const source = database(Array.from({ length: 2350 }, () => row("3")));
  assert.equal((await read(source)).length, 2350);
  assert.deepEqual(source.asked.map(({ from, to }) => [from, to]), [[0, 999], [1000, 1999], [2000, 2999]]);
});

test("a database that gives smaller pages still gives every row", async () => {
  const source = database(Array.from({ length: 250 }, () => row("2")), { cap: 100 });
  assert.equal((await read(source)).length, 250);
  assert.deepEqual(source.asked.map(({ from }) => from), [0, 100, 200]);
});

test("a read that failed or is not complete is null, never a smaller list", async () => {
  const many = Array.from({ length: 1500 }, () => row("1"));
  assert.equal(await read(database(many, { broken: () => true })), null);
  assert.equal(await read(database(many, { broken: ({ from }) => from > 0 })), null);
  assert.equal(await read(database([row("1")], { total: 2, cap: 1 })), null);
  assert.equal(await read(database([], { total: 5 })), null);
  assert.equal(await read({ readPage: async () => { throw new Error("offline"); } }), null);
  assert.equal(await read(database([row("abc")])), null);
  assert.equal(await read(database([{ amount: 5, currency_code: "JPY" }])), null);
  assert.equal(await read(database([row(null, null)])), null);
  assert.equal(await read(database([row("1", "JPY", { account_entries: [{ account_id: ACCOUNT }, { account_id: ACCOUNT }] })])), null);
});

test("currencies are never added together, and each keeps its own decimals; only yen is not an estimate", () => {
  assert.deepEqual(
    laterExpenseAmounts([expense("4.5", "USD"), expense("3200000", "VND"), expense("12.30", "USD"), expense("42000"), expense("0.1", "EUR"), expense("0.2", "EUR")]),
    [
      { amount: "¥42,000", estimated: false },
      { amount: "₫3,200,000", estimated: true },
      { amount: "$16.80", estimated: true },
      { amount: "€0.30", estimated: true },
    ],
  );
  assert.deepEqual(laterExpenseAmounts([expense("9007199254740993"), expense("1")]), [{ amount: "¥9,007,199,254,740,994", estimated: false }]);
  assert.deepEqual(laterExpenseAmounts([]), []);
});
