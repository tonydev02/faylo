import assert from "node:assert/strict";
import test from "node:test";
import { shouldCloseAccountMenuOnFocusOut } from "../src/lib/shell/account-menu-focus.ts";

const inside = (node) => node === "inside";
const outside = () => false;

test("focus moving to an element outside the menu closes it", () => {
  assert.equal(shouldCloseAccountMenuOnFocusOut("outside-node", outside), true);
});

test("focus moving to an element inside the menu keeps it open", () => {
  assert.equal(shouldCloseAccountMenuOnFocusOut("inside", inside), false);
});

test("a focus-out with no target keeps the menu open (Safari does not focus buttons on click)", () => {
  assert.equal(shouldCloseAccountMenuOnFocusOut(null, outside), false);
});
