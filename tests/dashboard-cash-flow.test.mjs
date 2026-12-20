import assert from "node:assert/strict";
import test from "node:test";
import { buildDailyCashFlow, cashFlowAxisTicks, dayUnresolvedNote, reportedDayCount, runningIncompleteNote } from "../src/lib/dashboard/cash-flow.ts";
import { periodForLocalDate } from "../src/lib/dashboard/reporting-period.ts";

// Plot widths the chart renders at: a desktop card, and a 390px phone (about 196px of plot after the axis margins).
const DESKTOP_PLOT_WIDTH = 640;
const MOBILE_PLOT_WIDTH = 196;

// Independent model of the rendered labels: about 7px a character, anchored at the start, middle or end.
function labelBoxes(ticks, plotWidth, periodDays) {
  const lastIndex = periodDays - 1;
  return ticks.map((tick, position) => {
    const width = tick.label.length * 7;
    const x = (plotWidth * tick.index) / lastIndex;
    const anchor = position === 0 ? "start" : tick.index === lastIndex ? "end" : "middle";
    if (anchor === "start") return { label: tick.label, left: x, right: x + width };
    if (anchor === "end") return { label: tick.label, left: x - width, right: x };
    return { label: tick.label, left: x - width / 2, right: x + width / 2 };
  });
}

function periodDaysOf(startOn, endOn) {
  return (Date.parse(`${endOn}T00:00:00Z`) - Date.parse(`${startOn}T00:00:00Z`)) / 86400000 + 1;
}
import { monthEndDate } from "../src/lib/dashboard/monthly-summary.ts";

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

// A calendar month as a period: the series helper takes the period bounds, so the month key is expanded here.
function flow({ monthStart, ...input }) {
  return buildDailyCashFlow({ startOn: monthStart, endOn: monthEndDate(monthStart), ...input });
}

test("a completed month reports through its last day, a current month stops at today", () => {
  assert.equal(reportedDayCount("2026-11-01", "2026-11-30", "2026-12-18"), 30);
  assert.equal(reportedDayCount("2026-12-01", "2026-12-31", "2026-12-18"), 18);
  assert.equal(reportedDayCount("2026-12-01", "2026-12-31", "2026-12-01"), 1);
  assert.equal(reportedDayCount("2028-02-01", "2028-02-29", "2028-12-18"), 29);
  assert.equal(reportedDayCount("2027-02-01", "2027-02-28", "2028-12-18"), 28);
  assert.equal(reportedDayCount("2027-02-01", "2027-02-28", "2026-12-18"), 0, "a future period has no reported days");
  assert.throws(() => reportedDayCount("2026-12-25", "2026-12-24", "2026-12-18"), /end/);
});

test("a period that starts mid-month reports from its start day, to today when it is current", () => {
  assert.equal(reportedDayCount("2026-12-25", "2027-01-24", "2026-12-28"), 4, "25 to 28 December");
  assert.equal(reportedDayCount("2026-11-25", "2026-12-24", "2026-12-28"), 30, "a completed period runs to its end");
  const series = buildDailyCashFlow({ startOn: "2026-12-25", endOn: "2027-01-24", today: "2026-12-28", rows: [] });
  assert.equal(series.days[0].date, "2026-12-25");
  assert.equal(series.days.at(-1).date, "2026-12-28");
  assert.equal(series.periodDays, 31, "the axis still covers the whole period");
  assert.equal(series.endOn, "2027-01-24");
});

test("the series has one point per reported day and marks only the current day as today", () => {
  const current = flow({ monthStart: "2026-12-01", today: "2026-12-18", rows: [] });
  assert.equal(current.days.length, 18);
  assert.equal(current.days.at(-1).date, "2026-12-18");
  assert.equal(current.days.filter((day) => day.isToday).length, 1);
  assert.equal(current.days.at(-1).isToday, true);

  const completed = flow({ monthStart: "2026-11-01", today: "2026-12-18", rows: [] });
  assert.equal(completed.days.length, 30);
  assert.equal(completed.days.some((day) => day.isToday), false);
});

test("running totals accumulate income and expenses separately and carry days without activity forward", () => {
  const series = flow({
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
  const series = flow({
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
  const series = flow({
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
  const series = flow({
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
  const series = flow({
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
  const series = flow({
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
  const series = flow({ monthStart: "2026-10-01", today: "2026-12-18", rows: [] });
  assert.equal(series.isEmpty, true);
  assert.equal(series.days.length, 31);
  assert.ok(series.days.every((day) => day.income.runningJpy === "0" && day.expense.runningJpy === "0"));
});

test("malformed row dates are rejected rather than placed on the chart", () => {
  assert.throws(() => flow({
    monthStart: "2026-11-01",
    today: "2026-12-18",
    rows: [row("2026-11-31x", "expense")],
  }), /calendar date/);
});

test("the running unresolved count accumulates per kind, so every later total stays labelled incomplete", () => {
  const series = flow({
    monthStart: "2026-11-01",
    today: "2026-12-18",
    rows: [
      row("2026-11-05", "expense", { resolvedJpyTotal: "400", resolvedTransactionCount: 1, unresolvedTransactionCount: 1 }),
      row("2026-11-07", "expense", { resolvedJpyTotal: null, resolvedTransactionCount: 0, unresolvedTransactionCount: 2 }),
      row("2026-11-07", "income", { resolvedJpyTotal: "900" }),
    ],
  });
  const at = (day) => series.days[day - 1];
  assert.equal(at(4).expense.runningUnresolvedCount, 0, "before the first unresolved day the total is complete");
  assert.equal(at(5).expense.runningUnresolvedCount, 1);
  assert.equal(at(5).expense.dayUnresolvedCount, 1);
  assert.equal(at(6).expense.runningUnresolvedCount, 1, "a later day with no unresolved conversion keeps the total incomplete");
  assert.equal(at(6).expense.dayUnresolvedCount, 0);
  assert.equal(at(7).expense.runningUnresolvedCount, 3, "unresolved conversions accumulate across days");
  assert.equal(at(30).expense.runningUnresolvedCount, 3);
  assert.equal(at(30).income.runningUnresolvedCount, 0, "unresolved conversions of one kind do not mark the other kind");
  assert.equal(at(7).income.runningJpy, "900");
});

test("the running figure on an unresolved day is the resolved part only, and it is labelled", () => {
  const series = flow({
    monthStart: "2026-11-01",
    today: "2026-12-18",
    rows: [row("2026-11-05", "expense", { resolvedJpyTotal: "400", resolvedTransactionCount: 1, unresolvedTransactionCount: 1 })],
  });
  const day = series.days[4].expense;
  assert.equal(day.runningJpy, "400");
  assert.equal(runningIncompleteNote(day), "incomplete · 1 rate missing so far");
  assert.equal(dayUnresolvedNote(day), "1 rate missing on this day");
});

test("labels are absent when every conversion up to the day has resolved", () => {
  const series = flow({ monthStart: "2026-11-01", today: "2026-12-18", rows: [row("2026-11-02", "income")] });
  assert.equal(runningIncompleteNote(series.days[5].income), null);
  assert.equal(dayUnresolvedNote(series.days[5].income), null);
});

test("labels pluralise the count of missing rates", () => {
  const value = { runningJpy: "0", dayUnresolvedCount: 2, runningUnresolvedCount: 3 };
  assert.equal(runningIncompleteNote(value), "incomplete · 3 rates missing so far");
  assert.equal(dayUnresolvedNote(value), "2 rates missing on this day");
});

test("a kind with unresolved conversions and none resolved has no total, rather than a zero total", () => {
  const series = flow({
    monthStart: "2026-11-01",
    today: "2026-12-18",
    rows: [
      row("2026-11-04", "expense", { resolvedJpyTotal: null, resolvedTransactionCount: 0, unresolvedTransactionCount: 2, transactionCount: 2 }),
      row("2026-11-05", "income", { resolvedJpyTotal: "300" }),
    ],
  });
  assert.equal(series.expense.resolvedJpy, null, "unconverted expenses are never shown as a zero total");
  assert.equal(series.expense.unresolvedCount, 2);
  assert.equal(series.income.resolvedJpy, "300");
});

test("a kind with some conversions resolved keeps the partial total and its missing count", () => {
  const series = flow({
    monthStart: "2026-11-01",
    today: "2026-12-18",
    rows: [
      row("2026-11-04", "expense", { resolvedJpyTotal: "400", resolvedTransactionCount: 1, unresolvedTransactionCount: 1, transactionCount: 2 }),
    ],
  });
  assert.equal(series.expense.resolvedJpy, "400");
  assert.equal(series.expense.unresolvedCount, 1);
});

test("a kind with no transactions in the month has a zero total, not a missing one", () => {
  const series = flow({ monthStart: "2026-11-01", today: "2026-12-18", rows: [] });
  assert.equal(series.income.resolvedJpy, "0");
  assert.equal(series.expense.resolvedJpy, "0");
});

test("before any conversion has resolved in the month, a running total is unknown rather than zero", () => {
  const series = flow({
    monthStart: "2026-11-01",
    today: "2026-12-18",
    rows: [
      row("2026-11-05", "expense", { resolvedJpyTotal: null, resolvedTransactionCount: 0, unresolvedTransactionCount: 1, transactionCount: 1 }),
      row("2026-11-06", "expense", { resolvedJpyTotal: null, resolvedTransactionCount: 0, unresolvedTransactionCount: 1, transactionCount: 1 }),
      row("2026-11-08", "expense", { resolvedJpyTotal: "300" }),
    ],
  });
  const expense = (day) => series.days[day - 1].expense;
  assert.equal(expense(4).runningJpy, "0", "a day before any activity is a genuine zero");
  assert.equal(expense(5).runningJpy, null, "nothing has converted yet: the running total is not zero");
  assert.equal(expense(6).runningJpy, null);
  assert.equal(expense(7).runningJpy, null);
  assert.equal(expense(8).runningJpy, "300", "the line starts at the first resolved amount");
  assert.equal(series.days[1].income.runningJpy, "0", "the other kind is unaffected");
});

test("a running total with resolved amounts keeps its resolved figure even while incomplete", () => {
  const series = flow({
    monthStart: "2026-11-01",
    today: "2026-12-18",
    rows: [
      row("2026-11-03", "income", { resolvedJpyTotal: "100" }),
      row("2026-11-04", "income", { resolvedJpyTotal: null, resolvedTransactionCount: 0, unresolvedTransactionCount: 1 }),
    ],
  });
  assert.equal(series.days[3].income.runningJpy, "100");
  assert.equal(series.days[3].income.runningUnresolvedCount, 1);
});

test("the x-axis runs over every day of the period, with its end dates and clear day marks between", () => {
  // Jan 1 is two days after Dec 30 and is dropped; the first and last labels always stay.
  assert.deepEqual(cashFlowAxisTicks("2026-12-25", "2027-01-24", DESKTOP_PLOT_WIDTH).map((tick) => tick.label), ["Dec 25", "30", "5", "10", "15", "20", "Jan 24"]);
  assert.deepEqual(cashFlowAxisTicks("2026-11-28", "2026-12-27", DESKTOP_PLOT_WIDTH).map((tick) => tick.label), ["Nov 28", "5", "10", "15", "20", "Dec 27"]);
  assert.equal(cashFlowAxisTicks("2026-12-25", "2027-01-24", DESKTOP_PLOT_WIDTH).at(-1).index, 30, "the end label sits on the last of 31 days");
  assert.deepEqual(cashFlowAxisTicks("2026-12-01", "2026-12-31", DESKTOP_PLOT_WIDTH).map((tick) => tick.label), ["Dec 1", "5", "10", "15", "20", "25", "Dec 31"]);
});

test("a pay-cycle period that is current keeps its full axis while the running totals stop at today", () => {
  const series = buildDailyCashFlow({ startOn: "2026-12-25", endOn: "2027-01-24", today: "2026-12-28", rows: [] });
  assert.equal(series.periodDays, 31);
  assert.equal(series.days.length, 4);
});

test("axis labels keep at least four days apart for every start day and period", () => {
  const startDays = Array.from({ length: 28 }, (_, index) => index + 1);
  for (const startDay of startDays) {
    const periods = new Map();
    for (let day = new Date("2026-12-01T00:00:00Z"); day <= new Date("2027-03-31T00:00:00Z"); day = new Date(day.getTime() + 86400000)) {
      const local = day.toISOString().slice(0, 10);
      const period = periodForLocalDate(local, startDay);
      periods.set(period.periodKey, period);
    }
    for (const period of periods.values()) {
      const ticks = cashFlowAxisTicks(period.startOn, period.endOn, DESKTOP_PLOT_WIDTH);
      const periodDays = (Date.parse(`${period.endOn}T00:00:00Z`) - Date.parse(`${period.startOn}T00:00:00Z`)) / 86400000 + 1;
      assert.equal(ticks[0].index, 0, `first label on day one for start day ${startDay}`);
      assert.equal(ticks.at(-1).index, periodDays - 1, `last label on the final day for start day ${startDay}`);
      for (let index = 1; index < ticks.length; index += 1) {
        assert.ok(ticks[index].index - ticks[index - 1].index >= 4, `labels ${ticks[index - 1].label} and ${ticks[index].label} too close for start day ${startDay}`);
      }
    }
  }
});

test("on a phone plot the axis labels keep 12px clear and the first and last labels stay", () => {
  const checked = new Set();
  for (let startDay = 1; startDay <= 28; startDay += 1) {
    for (let day = Date.parse("2026-12-01T00:00:00Z"); day <= Date.parse("2027-03-31T00:00:00Z"); day += 86400000 * 3) {
      const period = periodForLocalDate(new Date(day).toISOString().slice(0, 10), startDay);
      const key = `${period.startOn}|${period.endOn}`;
      if (checked.has(key)) continue;
      checked.add(key);
      const days = periodDaysOf(period.startOn, period.endOn);
      const ticks = cashFlowAxisTicks(period.startOn, period.endOn, MOBILE_PLOT_WIDTH);
      assert.equal(ticks[0].index, 0, `first label on day one for ${key}`);
      assert.equal(ticks.at(-1).index, days - 1, `last label on the final day for ${key}`);
      const boxes = labelBoxes(ticks, MOBILE_PLOT_WIDTH, days);
      for (let position = 1; position < boxes.length; position += 1) {
        assert.ok(boxes[position].left >= boxes[position - 1].right + 12, `${boxes[position - 1].label} and ${boxes[position].label} crowd on a phone for ${key}`);
      }
    }
  }
  assert.ok(checked.size > 100);
});

test("on a phone plot the December 25 to January 24 axis reads Dec 25, 5, 10, Jan 24", () => {
  assert.deepEqual(cashFlowAxisTicks("2026-12-25", "2027-01-24", MOBILE_PLOT_WIDTH).map((tick) => tick.label), ["Dec 25", "5", "10", "Jan 24"]);
});

test("on a phone plot a December and a February period starting on day 1 keep their labels apart", () => {
  assert.deepEqual(cashFlowAxisTicks("2026-12-01", "2026-12-31", MOBILE_PLOT_WIDTH).map((tick) => tick.label), ["Dec 1", "10", "15", "20", "Dec 31"]);
  assert.deepEqual(cashFlowAxisTicks("2027-02-01", "2027-02-28", MOBILE_PLOT_WIDTH).map((tick) => tick.label), ["Feb 1", "10", "15", "Feb 28"]);
});
