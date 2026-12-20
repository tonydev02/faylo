import assert from "node:assert/strict";
import test from "node:test";
import { discardMessageFor, draftsMatch } from "../src/components/settings/settings-draft-rules.ts";

const saved = [{ name: "periodStartDay", index: 0, value: "25" }];

test("a draft matches the saved values when every control is back to its saved value", () => {
  assert.equal(draftsMatch([{ name: "periodStartDay", index: 0, value: "25" }], saved), true);
  assert.equal(draftsMatch([{ name: "periodStartDay", index: 0, value: "12" }], saved), false);
  assert.equal(draftsMatch([{ name: "shift", index: 0, value: "on", checked: true }], [{ name: "shift", index: 0, value: "on", checked: false }]), false);
  assert.equal(draftsMatch([{ name: "tags", index: 0, value: ["a"] }], [{ name: "tags", index: 0, value: ["a", "b"] }]), false);
});

test("the discard message names the form that is dirty", () => {
  assert.equal(discardMessageFor(["reporting-period"]), "Discard your unsaved reporting period change and continue?");
  assert.equal(discardMessageFor(["create"]), "Discard your unsaved payment-method changes and continue?");
  assert.equal(discardMessageFor(["rename:abc"]), "Discard your unsaved payment-method changes and continue?");
  assert.equal(discardMessageFor(["reporting-period", "create"]), "Discard your unsaved changes and continue?");
});
