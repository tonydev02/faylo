import assert from "node:assert/strict";
import test from "node:test";
import {
  activeTransactionFilterChips,
  clearTransactionFilterChips,
  removeTransactionFilterChip,
} from "../src/lib/transactions/filter-chips.ts";

const none = { search: "", kind: "all", status: "all", occurredFrom: "", occurredThrough: "", missingJpyConversion: false };
const everything = {
  search: "Lunch",
  kind: "expense",
  status: "posted",
  occurredFrom: "2026-10-01",
  occurredThrough: "2026-10-31",
  missingJpyConversion: true,
};

test("no chips when no chip filter is applied, and the search text never gets a chip", () => {
  assert.deepEqual(activeTransactionFilterChips(none), []);
  assert.deepEqual(activeTransactionFilterChips({ ...none, search: "Lunch" }), []);
});

test("each applied filter gets one chip with its visible label, in a fixed order", () => {
  const chips = activeTransactionFilterChips(everything);
  assert.deepEqual(chips.map((chip) => chip.key), ["occurredRange", "kind", "status", "missingJpyConversion"]);
  assert.deepEqual(chips.map((chip) => chip.label), [
    "Oct 1–31, 2026",
    "Type: Expenses",
    "Status: Posted",
    "Missing JPY conversion",
  ]);
});

test("the date range is one chip whether one or both bounds are set, and labels the bound that is set", () => {
  const label = (filters) => activeTransactionFilterChips(filters).find((chip) => chip.key === "occurredRange")?.label;
  assert.equal(label({ ...none, occurredFrom: "2026-10-05" }), "From Oct 5, 2026");
  assert.equal(label({ ...none, occurredThrough: "2026-10-31" }), "Through Oct 31, 2026");
  assert.equal(label({ ...none, occurredFrom: "2026-09-30", occurredThrough: "2026-10-02" }), "Sep 30, 2026–Oct 2, 2026");
  assert.equal(activeTransactionFilterChips({ ...none, occurredFrom: "2026-09-30", occurredThrough: "2026-10-02" }).length, 1);
});

test("the chip count equals the number of applied chip filters in every combination", () => {
  const options = {
    occurredRange: { occurredFrom: "2026-10-01", occurredThrough: "2026-10-31" },
    kind: { kind: "income" },
    status: { status: "voided" },
    missingJpyConversion: { missingJpyConversion: true },
  };
  const keys = Object.keys(options);
  for (let mask = 0; mask < 1 << keys.length; mask += 1) {
    let filters = { ...none, search: "Lunch" };
    let expected = 0;
    keys.forEach((key, index) => {
      if (mask & (1 << index)) {
        filters = { ...filters, ...options[key] };
        expected += 1;
      }
    });
    assert.equal(activeTransactionFilterChips(filters).length, expected, `combination ${mask}`);
  }
});

test("removing one chip removes only that filter and keeps the other applied values, including search", () => {
  const expectedRemovals = {
    occurredRange: { occurredFrom: "", occurredThrough: "" },
    kind: { kind: "all" },
    status: { status: "all" },
    missingJpyConversion: { missingJpyConversion: false },
  };
  for (const [key, cleared] of Object.entries(expectedRemovals)) {
    const next = removeTransactionFilterChip(everything, key);
    assert.deepEqual(next, { ...everything, ...cleared }, `removing ${key}`);
  }
});

test("clear all removes every chip filter and keeps the search text", () => {
  assert.deepEqual(clearTransactionFilterChips(everything), {
    ...everything,
    kind: "all",
    status: "all",
    occurredFrom: "",
    occurredThrough: "",
    missingJpyConversion: false,
  });
  assert.deepEqual(activeTransactionFilterChips(clearTransactionFilterChips(everything)), []);
});
