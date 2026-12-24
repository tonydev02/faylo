import assert from "node:assert/strict";
import test from "node:test";
import { clampPage, pageCount, pageItems, pageSpan, parsePageParam, TRANSACTION_LIST_PAGE_SIZE } from "../src/lib/transactions/pager.ts";

// Expected values are written out by hand from the ticket (#161), not computed the way the code does.

test("the transaction list shows 10 rows per page", () => {
  assert.equal(TRANSACTION_LIST_PAGE_SIZE, 10);
});

test("page count rounds up and is never below one page", () => {
  assert.equal(pageCount(0, 10), 1);
  assert.equal(pageCount(1, 10), 1);
  assert.equal(pageCount(10, 10), 1);
  assert.equal(pageCount(11, 10), 2);
  assert.equal(pageCount(118, 10), 12);
  assert.equal(pageCount(120, 10), 12);
});

test("a requested page is clamped to the valid range", () => {
  assert.equal(clampPage(0, 5), 1);
  assert.equal(clampPage(-3, 5), 1);
  assert.equal(clampPage(Number.NaN, 5), 1);
  assert.equal(clampPage(3, 5), 3);
  assert.equal(clampPage(9, 5), 5);
  assert.equal(clampPage(2, 1), 1);
});

test("the page parameter accepts only positive whole numbers, otherwise the first page", () => {
  assert.equal(parsePageParam(undefined), 1);
  assert.equal(parsePageParam(""), 1);
  assert.equal(parsePageParam("1"), 1);
  assert.equal(parsePageParam("3"), 3);
  assert.equal(parsePageParam("0"), 1);
  assert.equal(parsePageParam("-2"), 1);
  assert.equal(parsePageParam("2.5"), 1);
  assert.equal(parsePageParam("1e3"), 1);
  assert.equal(parsePageParam("abc"), 1);
  assert.equal(parsePageParam(" 4"), 1);
});

test("a huge page parameter is capped at the repository's page limit", () => {
  assert.equal(parsePageParam("20000"), 20000);
  assert.equal(parsePageParam("999999999"), 20000);
});

// Page items: numbers, and gaps where one or more pages are hidden. A gap that hides exactly one page shows that page
// instead, so an ellipsis never stands for a single page.
const PAGE = (page) => ({ type: "page", page });
const GAP = { type: "gap" };

test("seven or fewer pages show every number", () => {
  assert.deepEqual(pageItems(4, 7), [1, 2, 3, 4, 5, 6, 7].map(PAGE));
  assert.deepEqual(pageItems(1, 1), [PAGE(1)]);
  assert.deepEqual(pageItems(1, 3), [1, 2, 3].map(PAGE));
});

test("from eight pages, the first, last and the current page with one neighbour each side", () => {
  assert.deepEqual(pageItems(1, 8), [PAGE(1), PAGE(2), GAP, PAGE(8)]);
  assert.deepEqual(pageItems(1, 12), [PAGE(1), PAGE(2), GAP, PAGE(12)]);
  assert.deepEqual(pageItems(12, 12), [PAGE(1), GAP, PAGE(11), PAGE(12)]);
  assert.deepEqual(pageItems(10, 12), [PAGE(1), GAP, PAGE(9), PAGE(10), PAGE(11), PAGE(12)]);
  assert.deepEqual(pageItems(5, 12), [PAGE(1), GAP, PAGE(4), PAGE(5), PAGE(6), GAP, PAGE(12)]);
  assert.deepEqual(pageItems(50, 100), [PAGE(1), GAP, PAGE(49), PAGE(50), PAGE(51), GAP, PAGE(100)]);
});

test("a single hidden page is shown as a number, not as an ellipsis", () => {
  assert.deepEqual(pageItems(4, 12), [1, 2, 3, 4, 5].map(PAGE).concat([GAP, PAGE(12)]));
  assert.deepEqual(pageItems(9, 12), [PAGE(1), GAP, PAGE(8), PAGE(9), PAGE(10), PAGE(11), PAGE(12)]);
});

test("the page span shows the rows of a page, with the total", () => {
  assert.deepEqual(pageSpan(1, 10, 10), { first: 1, last: 10 });
  assert.deepEqual(pageSpan(5, 10, 10), { first: 41, last: 50 });
  assert.deepEqual(pageSpan(12, 10, 8), { first: 111, last: 118 });
  assert.equal(pageSpan(3, 10, 0), null);
});
