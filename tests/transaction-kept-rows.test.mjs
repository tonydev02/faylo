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
