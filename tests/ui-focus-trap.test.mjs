import assert from "node:assert/strict";
import test from "node:test";
import { isPointOutsideRect, nextTrappedFocusIndex } from "../src/lib/ui/focus-trap.ts";

test("Tab from the last focusable element wraps to the first", () => {
  assert.equal(nextTrappedFocusIndex(3, 2, false), 0);
});

test("Shift+Tab from the first focusable element wraps to the last", () => {
  assert.equal(nextTrappedFocusIndex(3, 0, true), 2);
});

test("Tab between inner elements is left to the browser", () => {
  assert.equal(nextTrappedFocusIndex(3, 0, false), null);
  assert.equal(nextTrappedFocusIndex(3, 1, true), null);
  assert.equal(nextTrappedFocusIndex(3, 1, false), null);
});

test("focus outside the dialog is pulled in: first on Tab, last on Shift+Tab", () => {
  assert.equal(nextTrappedFocusIndex(3, -1, false), 0);
  assert.equal(nextTrappedFocusIndex(3, -1, true), 2);
});

test("a dialog with one focusable element keeps focus on it", () => {
  assert.equal(nextTrappedFocusIndex(1, 0, false), 0);
  assert.equal(nextTrappedFocusIndex(1, 0, true), 0);
});

test("a dialog with no focusable element has nowhere to send focus", () => {
  assert.equal(nextTrappedFocusIndex(0, -1, false), null);
});

test("a point outside the dialog rectangle is a scrim click", () => {
  const rect = { left: 1000, top: 0, right: 1440, bottom: 900 };
  assert.equal(isPointOutsideRect(rect, 500, 400), true);
  assert.equal(isPointOutsideRect(rect, 999, 400), true);
  assert.equal(isPointOutsideRect(rect, 1200, 901), true);
});

test("a point inside the dialog rectangle, including its edges, is not a scrim click", () => {
  const rect = { left: 1000, top: 0, right: 1440, bottom: 900 };
  assert.equal(isPointOutsideRect(rect, 1000, 0), false);
  assert.equal(isPointOutsideRect(rect, 1440, 900), false);
  assert.equal(isPointOutsideRect(rect, 1200, 450), false);
});
