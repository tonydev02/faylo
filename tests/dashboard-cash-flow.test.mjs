import assert from "node:assert/strict";
import test from "node:test";
import { buildDailyCashFlow, cashFlowLastDay } from "../src/lib/dashboard/cash-flow.ts";

function row(date, kind, values = {}) {
  return {
    date,
    kind,
    transactionCount: values.transactionCount ?? 1,
    resolvedJpyTotal: values.resolvedJpyTotal === undefined ? "100" : values.resolvedJpyTotal,
    resolvedTransactionCount: values.resolvedTransactionCount ?? 1,
    unresolvedTransactionCount: values.unresolvedTransactionCount ?? 0,
  };
}

test("a completed month runs through its last calendar day, a current month stops at today", () => {
  assert.equal(cashFlowLastDay("2026-11-01", "2026-12-18"), 30);
  assert.equal(cashFlowLastDay("2026-12-01", "2026-12-18"), 18);
  assert.equal(cashFlowLastDay("2026-12-01", "2026-12-01"), 1);
  assert.equal(cashFlowLastDay("2028-02-01", "2028-12-18"), 29);
  assert.equal(cashFlowLastDay("2027-02-01", "2028-12-18"), 28);
  assert.equal(cashFlowLastDay("2027-02-01", "2026-12-18"), 0, "a future month has no days");
  assert.throws(() => cashFlowLastDay("2026-11-15", "2026-12-18"), /first day/);
});

test("the series has one point per reported day and marks only the current day as today", () => {
  const current = buildDailyCashFlow({ monthStart: "2026-12-01", today: "2026-12-18", rows: [] });
  assert.equal(current.days.length, 18);
  assert.equal(current.days.at(-1).date, "2026-12-18");
  assert.equal(current.days.filter((day) => day.isToday).length, 1);
  assert.equal(current.days.at(-1).isToday, true);

  const completed = buildDailyCashFlow({ monthStart: "2026-11-01", today: "2026-12-18", rows: [] });
  assert.equal(completed.days.length, 30);
  assert.equal(completed.days.some((day) => day.isToday), false);
});

test("running totals accumulate income and expenses separately and carry days without activity forward", () => {
  const series = buildDailyCashFlow({
    monthStart: "2026-11-01",
    today: "2026-12-18",
    rows: [
      row("2026-11-03", "income", { resolvedJpyTotal: "1000" }),
      row("2026-11-03", "expense", { resolvedJpyTotal: "250" }),
      row("2026-11-10", "expense", { resolvedJpyTotal: "50" }),
    ],
  });
  const byDate = new Map(series.days.map((day) => [day.date, day]));
  assert.equal(byDate.get("2026-11-01").income.runningJpy, "0", "a day before any activity is a genuine zero");
  assert.equal(byDate.get("2026-11-02").income.runningJpy, "0");
  assert.equal(byDate.get("2026-11-03").income.runningJpy, "1000");
  assert.equal(byDate.get("2026-11-03").expense.runningJpy, "250");
  assert.equal(byDate.get("2026-11-09").expense.runningJpy, "250");
  assert.equal(byDate.get("2026-11-10").expense.runningJpy, "300");
  assert.equal(byDate.get("2026-11-30").income.runningJpy, "1000");
  assert.equal(byDate.get("2026-11-30").expense.runningJpy, "300");
  assert.equal(series.income.resolvedJpy, "1000");
  assert.equal(series.expense.resolvedJpy, "300");
  assert.equal(series.income.transactionCount, 1);
  assert.equal(series.expense.transactionCount, 2);
  assert.equal(series.isEmpty, false);
});

test("a day with an unresolved conversion is flagged and its resolved part still counts toward the running total", () => {
  const series = buildDailyCashFlow({
    monthStart: "2026-11-01",
    today: "2026-12-18",
    rows: [
      row("2026-11-05", "expense", { resolvedJpyTotal: "400", resolvedTransactionCount: 1, unresolvedTransactionCount: 1, transactionCount: 2 }),
      row("2026-11-06", "expense", { resolvedJpyTotal: null, resolvedTransactionCount: 0, unresolvedTransactionCount: 1 }),
    ],
  });
  const [november5, november6, november7] = [series.days[4], series.days[5], series.days[6]];
  assert.equal(november5.expense.dayUnresolvedCount, 1);
  assert.equal(november5.expense.runningJpy, "400");
  assert.equal(november6.expense.dayUnresolvedCount, 1, "a day with only unresolved conversions is marked");
  assert.equal(november6.expense.runningJpy, "400", "an unresolved day adds nothing; it is never converted to zero or to a guessed amount");
  assert.equal(november7.expense.dayUnresolvedCount, 0);
  assert.equal(november7.income.dayUnresolvedCount, 0);
  assert.equal(series.expense.unresolvedCount, 2);
  assert.equal(series.expense.resolvedJpy, "400");
});

test("unresolved days in the other kind do not mark this kind", () => {
  const series = buildDailyCashFlow({
    monthStart: "2026-11-01",
    today: "2026-12-18",
    rows: [row("2026-11-08", "income", { resolvedJpyTotal: null, resolvedTransactionCount: 0, unresolvedTransactionCount: 1 })],
  });
  const day = series.days[7];
  assert.equal(day.income.dayUnresolvedCount, 1);
  assert.equal(day.expense.dayUnresolvedCount, 0);
  assert.equal(series.expense.unresolvedCount, 0);
});

test("current month values after today are not reported even if a row is passed for them", () => {
  const series = buildDailyCashFlow({
    monthStart: "2026-12-01",
    today: "2026-12-18",
    rows: [
      row("2026-12-18", "income", { resolvedJpyTotal: "60" }),
      row("2026-12-19", "expense", { resolvedJpyTotal: "999" }),
    ],
  });
  assert.equal(series.days.at(-1).date, "2026-12-18");
  assert.equal(series.days.at(-1).income.runningJpy, "60");
  assert.equal(series.expense.resolvedJpy, "0", "the row after the cutoff is not summed into the month");
  assert.equal(series.expense.transactionCount, 0);
});

test("rows from another month are ignored so month boundaries follow the owner-local day", () => {
  const series = buildDailyCashFlow({
    monthStart: "2026-11-01",
    today: "2026-12-18",
    rows: [
      row("2026-10-31", "expense", { resolvedJpyTotal: "500" }),
      row("2026-11-01", "expense", { resolvedJpyTotal: "70" }),
      row("2026-11-30", "expense", { resolvedJpyTotal: "30" }),
      row("2026-12-01", "expense", { resolvedJpyTotal: "900" }),
    ],
  });
  assert.equal(series.days[0].expense.runningJpy, "70");
  assert.equal(series.days.at(-1).expense.runningJpy, "100");
  assert.equal(series.expense.resolvedJpy, "100");
  assert.equal(series.expense.transactionCount, 2);
});

test("large whole-yen totals are summed exactly", () => {
  const series = buildDailyCashFlow({
    monthStart: "2026-11-01",
    today: "2026-12-18",
    rows: [
      row("2026-11-02", "income", { resolvedJpyTotal: "9007199254740993" }),
      row("2026-11-03", "income", { resolvedJpyTotal: "7" }),
    ],
  });
  assert.equal(series.days.at(-1).income.runningJpy, "9007199254741000");
  assert.equal(series.income.resolvedJpy, "9007199254741000");
});

test("an empty month is reported as empty with zero running totals", () => {
  const series = buildDailyCashFlow({ monthStart: "2026-10-01", today: "2026-12-18", rows: [] });
  assert.equal(series.isEmpty, true);
  assert.equal(series.days.length, 31);
  assert.ok(series.days.every((day) => day.income.runningJpy === "0" && day.expense.runningJpy === "0"));
});

test("malformed row dates are rejected rather than placed on the chart", () => {
  assert.throws(() => buildDailyCashFlow({
    monthStart: "2026-11-01",
    today: "2026-12-18",
    rows: [row("2026-11-31x", "expense")],
  }), /calendar date/);
});
