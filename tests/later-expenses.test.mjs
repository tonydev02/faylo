import assert from "node:assert/strict";
import test from "node:test";
import { LATER_EXPENSES_PAGE_SIZE, laterExpenseAmounts, readLaterExpenses } from "../src/lib/dashboard/later-expenses.ts";

// #282: the expenses dated after today and up to the period's last day, summed per currency for the Daily allowance card.
const row = (amount, currency = "JPY") => ({ amount, currency_code: currency });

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

test("one small page is one read, from the day after today through the last day", async () => {
  const source = database([row("30000"), row("12000")]);
  assert.deepEqual(await read(source), ["¥42,000"]);
  assert.deepEqual(source.asked, [{ after: "2026-12-29", through: "2026-12-31", from: 0, to: 999 }]);
});

test("nothing dated later gives no amount", async () => {
  assert.deepEqual(await read(database([])), []);
});

test("on the last day there is no later day, so nothing is read", async () => {
  const source = database([row("1")]);
  assert.deepEqual(await read(source, "2026-12-31"), []);
  assert.deepEqual(source.asked, []);
});

test("every row counts when there are more than one page", async () => {
  const source = database(Array.from({ length: 2350 }, () => row("3")));
  assert.deepEqual(await read(source), ["¥7,050"]);
  assert.deepEqual(source.asked.map(({ from, to }) => [from, to]), [[0, 999], [1000, 1999], [2000, 2999]]);
});

test("a database that gives smaller pages still gives every row", async () => {
  const source = database(Array.from({ length: 250 }, () => row("2")), { cap: 100 });
  assert.deepEqual(await read(source), ["¥500"]);
  assert.deepEqual(source.asked.map(({ from }) => from), [0, 100, 200]);
});

test("a read that failed or is not complete is null, never a smaller amount", async () => {
  const many = Array.from({ length: 1500 }, () => row("1"));
  assert.equal(await read(database(many, { broken: () => true })), null);
  assert.equal(await read(database(many, { broken: ({ from }) => from > 0 })), null);
  assert.equal(await read(database([row("1")], { total: 2, cap: 1 })), null);
  assert.equal(await read(database([], { total: 5 })), null);
  assert.equal(await read({ readPage: async () => { throw new Error("offline"); } }), null);
  assert.equal(await read(database([row("abc")])), null);
  assert.equal(await read(database([{ amount: 5, currency_code: "JPY" }])), null);
  assert.equal(await read(database([row(null, null)])), null);
});

test("currencies are never added together, and each keeps its own decimals", () => {
  assert.deepEqual(
    laterExpenseAmounts([row("4.5", "USD"), row("3200000", "VND"), row("12.30", "USD"), row("42000"), row("0.1", "EUR"), row("0.2", "EUR")]),
    ["¥42,000", "₫3,200,000", "$16.80", "€0.30"],
  );
  assert.deepEqual(laterExpenseAmounts([row("9007199254740993"), row("1")]), ["¥9,007,199,254,740,994"]);
});
