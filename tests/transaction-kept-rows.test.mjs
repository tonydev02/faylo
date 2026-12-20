import assert from "node:assert/strict";
import test from "node:test";
import { mergeKeptRows, shownItems } from "../src/lib/transactions/kept-rows.ts";

const row = (id) => ({ id, title: `Row ${id}` });
const ids = (items) => items.map((item) => `${item.row.id}${item.kept ? "*" : ""}`);

test("a fresh load without a resolution shows the server rows as they are", () => {
  const next = mergeKeptRows(shownItems([row("a"), row("b")]), [row("a"), row("b")], null);
  assert.deepEqual(ids(next), ["a", "b"]);
});

test("the just-resolved row is kept in its place, and the other rows stay", () => {
  const previous = shownItems([row("a"), row("b"), row("c")]);
  const next = mergeKeptRows(previous, [row("a"), row("c")], "b");
  assert.deepEqual(ids(next), ["a", "b*", "c"]);
});

test("a resolved row at the top or bottom of the list keeps its position", () => {
  assert.deepEqual(ids(mergeKeptRows(shownItems([row("a"), row("b")]), [row("b")], "a")), ["a*", "b"]);
  assert.deepEqual(ids(mergeKeptRows(shownItems([row("a"), row("b")]), [row("a")], "b")), ["a", "b*"]);
});

test("a kept row survives later loads of the same list until it is absent from the list view state", () => {
  const first = mergeKeptRows(shownItems([row("a"), row("b")]), [row("a")], "b");
  const second = mergeKeptRows(first, [row("a")], null);
  assert.deepEqual(ids(second), ["a", "b*"]);
});

test("two resolved rows are both kept, in their original order", () => {
  const first = mergeKeptRows(shownItems([row("a"), row("b"), row("c")]), [row("b"), row("c")], "a");
  assert.deepEqual(ids(first), ["a*", "b", "c"]);
  const second = mergeKeptRows(first, [row("c")], "b");
  assert.deepEqual(ids(second), ["a*", "b*", "c"]);
});

test("a row that was never shown in this view is not kept (resolved elsewhere or before the list loaded)", () => {
  const next = mergeKeptRows(shownItems([row("a")]), [row("a")], "z");
  assert.deepEqual(ids(next), ["a"]);
});

test("a candidate still present in the fresh rows is not kept, and is shown from the fresh data", () => {
  const next = mergeKeptRows(shownItems([row("a"), row("b")]), [row("a"), row("b")], "b");
  assert.deepEqual(ids(next), ["a", "b"]);
});

test("a row already kept that the server returns again is shown from the fresh data", () => {
  const first = mergeKeptRows(shownItems([row("a"), row("b")]), [row("a")], "b");
  const second = mergeKeptRows(first, [row("a"), row("b")], null);
  assert.deepEqual(ids(second), ["a", "b"]);
});

test("the kept item carries the row shown before the resolution", () => {
  const before = { id: "b", title: "Before resolve" };
  const next = mergeKeptRows(shownItems([row("a"), before]), [row("a")], "b");
  assert.equal(next[1].row, before);
  assert.equal(next[1].kept, true);
});

// Review fix (PR 114): a kept row is anchored after the nearest preceding row the server still returns,
// so rows shifted in from the next page always come after it.
const dated = (id, occurredOn) => ({ id, occurredOn });
const datedIds = (items) => items.map((item) => `${item.row.id}${item.kept ? "*" : ""}`);

test("last row on page, next page shifts in: the kept row stays before the shifted-in row", () => {
  const previous = shownItems([dated("a", "12-17"), dated("x", "12-17")]);
  const fresh = [dated("a", "12-17"), dated("d", "12-10")];
  const next = mergeKeptRows(previous, fresh, "x");
  assert.deepEqual(datedIds(next), ["a", "x*", "d"]);
  assert.deepEqual(next.map((item) => item.row.occurredOn), ["12-17", "12-17", "12-10"], "date order holds");
});

test("a kept row that was first on the page stays first", () => {
  const next = mergeKeptRows(shownItems([row("x"), row("a")]), [row("a")], "x");
  assert.deepEqual(ids(next), ["x*", "a"]);
});

test("two adjacent kept rows keep their relative order", () => {
  const first = mergeKeptRows(shownItems([row("a"), row("x"), row("y"), row("b")]), [row("a"), row("y"), row("b")], "x");
  assert.deepEqual(ids(first), ["a", "x*", "y", "b"]);
  const second = mergeKeptRows(first, [row("a"), row("b")], "y");
  assert.deepEqual(ids(second), ["a", "x*", "y*", "b"]);
});
