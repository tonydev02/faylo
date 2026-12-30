import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_STATUS_FILTER,
  countedRangeStatus,
  hiddenVoidedLabel,
  isStatusFiltered,
  parseStatusFilter,
  statusFilterParameter,
} from "../src/lib/transactions/status-filter.ts";
import { activeTransactionFilterChips, clearTransactionFilterChips, removeTransactionFilterChip } from "../src/lib/transactions/filter-chips.ts";
import { safeTransactionReturnTo, transactionActionHref, transactionFilterHref } from "../src/lib/transactions/workspace-url.ts";

const none = { search: "", kind: "all", status: "posted", occurredFrom: "", occurredThrough: "", categoryId: "", accountId: "", missingJpyConversion: false };
const id = "11111111-1111-4111-8111-111111111111";
const statusIn = (href) => new URL(href, "https://faylo.invalid").searchParams.get("status");

test("an address without a status, or with an unknown one, lists posted entries only (#281)", () => {
  assert.equal(DEFAULT_STATUS_FILTER, "posted");
  assert.equal(parseStatusFilter(""), "posted");
  assert.equal(parseStatusFilter("nonsense"), "posted");
});

test("an old bookmark with status=posted, and status=voided and status=all, keep their meaning (#281)", () => {
  assert.equal(parseStatusFilter("posted"), "posted");
  assert.equal(parseStatusFilter("voided"), "voided");
  assert.equal(parseStatusFilter("all"), "all");
  assert.equal(safeTransactionReturnTo("/transactions?status=posted"), "/transactions?status=posted");
});

test("the default is left out of addresses; All statuses and Voided are written, and each survives a round trip (#281)", () => {
  assert.equal(statusFilterParameter("posted"), undefined);
  assert.equal(transactionFilterHref(none), "/transactions");
  assert.equal(transactionFilterHref({ ...none, status: "all" }), "/transactions?status=all");
  assert.equal(transactionFilterHref({ ...none, status: "voided" }), "/transactions?status=voided");
  for (const status of ["posted", "voided", "all"]) {
    assert.equal(parseStatusFilter(statusIn(transactionFilterHref({ ...none, status })) ?? ""), status, status);
  }
});

test("the return address after a save keeps All statuses with the other filters and the page (#281)", () => {
  const source = "/transactions?q=Lunch&kind=expense&status=all&from=2026-12-01&to=2026-12-31&page=2";
  assert.equal(safeTransactionReturnTo(source), source);
  assert.equal(transactionActionHref(source, id, { notice: "voided" }), `${source}&selected=${id}&notice=voided`);
  assert.equal(safeTransactionReturnTo("/transactions?status=nonsense"), "/transactions");
});

test("the default status has no chip; All and Voided have one, and removing it or Clear all returns to the default (#281)", () => {
  assert.deepEqual(activeTransactionFilterChips(none), []);
  assert.deepEqual(activeTransactionFilterChips({ ...none, status: "all" }), [{ key: "status", label: "Status: All" }]);
  assert.deepEqual(activeTransactionFilterChips({ ...none, status: "voided" }), [{ key: "status", label: "Status: Voided" }]);
  for (const status of ["all", "voided"]) {
    assert.equal(removeTransactionFilterChip({ ...none, status }, "status").status, "posted");
    assert.equal(clearTransactionFilterChips({ ...none, status }).status, "posted");
  }
  assert.equal(isStatusFiltered("posted"), false);
  assert.equal(isStatusFiltered("all"), true);
  assert.equal(isStatusFiltered("voided"), true);
});

test("the M of 'Showing N of M' counts posted entries in the default and every entry otherwise (#281)", () => {
  assert.equal(countedRangeStatus("posted"), "posted");
  assert.equal(countedRangeStatus("all"), "all");
  assert.equal(countedRangeStatus("voided"), "all");
});

test("the hidden line counts voided entries, in the singular for one, and is absent for none (#281)", () => {
  assert.equal(hiddenVoidedLabel(0), null);
  assert.equal(hiddenVoidedLabel(1), "1 voided entry hidden");
  assert.equal(hiddenVoidedLabel(3), "3 voided entries hidden");
  assert.equal(hiddenVoidedLabel(1234), "1,234 voided entries hidden");
});
