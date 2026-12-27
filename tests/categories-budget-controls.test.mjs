import assert from "node:assert/strict";
import test from "node:test";
import { budgetControls } from "../src/lib/categories/budget-controls.ts";

// #192: which budget controls a drawer shows for one value in one month. Owner decisions: the marker and the tag need a
// default; a custom value with no default is removed as today; amounts are never compared.

const NOW = "2026-12-01";
const PAST = "2026-11-01";
const now = (overrides) => budgetControls({ isCustom: false, defaultJpy: null, monthStart: NOW, currentPeriodKey: NOW, defaultsAllowed: true, ...overrides });

test("a custom value with a default shows the marker and Reset, never Remove, whatever the amounts", () => {
  for (const defaultJpy of ["5000", "8000", "0"]) {
    const controls = now({ isCustom: true, defaultJpy });
    assert.equal(controls.marker, true, `default ${defaultJpy}`);
    assert.equal(controls.canReset, true, `default ${defaultJpy}`);
    assert.equal(controls.canRemove, false, `default ${defaultJpy}`);
  }
});

test("a custom value with no default is removed, with no marker and no Reset", () => {
  const controls = now({ isCustom: true, defaultJpy: null });
  assert.equal(controls.marker, false);
  assert.equal(controls.canReset, false);
  assert.equal(controls.canRemove, true);
});

test("an inherited value and no value at all show neither marker, Reset nor Remove", () => {
  for (const controls of [now({ isCustom: false, defaultJpy: "5000" }), now({ isCustom: false, defaultJpy: null })]) {
    assert.equal(controls.marker, false);
    assert.equal(controls.canReset, false);
    assert.equal(controls.canRemove, false);
  }
});

test("the current month offers the choice of this month or later; before the setup it is not offered", () => {
  assert.equal(now({}).apply, "choice");
  assert.equal(now({ defaultsAllowed: false }).apply, "not-set-up");
});

test("a past month is saved for that month only, also before the setup", () => {
  assert.equal(budgetControls({ isCustom: false, defaultJpy: null, monthStart: PAST, currentPeriodKey: NOW, defaultsAllowed: true }).apply, "past");
  assert.equal(budgetControls({ isCustom: false, defaultJpy: null, monthStart: PAST, currentPeriodKey: NOW, defaultsAllowed: false }).apply, "past");
});

test("a future month is saved for that month only, and a custom value with a default resets to the default (#231)", () => {
  const future = "2027-01-01";
  assert.equal(budgetControls({ isCustom: false, defaultJpy: null, monthStart: future, currentPeriodKey: NOW, defaultsAllowed: true }).apply, "past");
  const custom = budgetControls({ isCustom: true, defaultJpy: "5000", monthStart: future, currentPeriodKey: NOW, defaultsAllowed: true });
  assert.equal(custom.marker, true);
  assert.equal(custom.canReset, true);
});
