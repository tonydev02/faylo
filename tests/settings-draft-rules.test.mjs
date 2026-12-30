import assert from "node:assert/strict";
import test from "node:test";
import { discardMessageFor, draftKeysEndedBy, draftsMatch, mergeDraftKeys } from "../src/lib/forms/draft-rules.ts";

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

// #166 (B3, F41, F46): the Settings dialog close names the draft it discards, and says "close Settings".
test("the dialog close message names the draft it discards (B3, F46)", () => {
  assert.equal(discardMessageFor(["reporting-period"], "close"), "Discard your unsaved reporting period change and close Settings?");
  assert.equal(discardMessageFor(["create"], "close"), "Discard your unsaved payment-method changes and close Settings?");
  assert.equal(discardMessageFor(["rename:abc"], "close"), "Discard your unsaved payment-method changes and close Settings?");
  assert.equal(discardMessageFor(["reporting-period", "create"], "close"), "Discard your unsaved changes and close Settings?");
});

// #206: a sign-out asks for the drafts of both checks, and names a form found by both only once.
test("the draft keys of two checks are joined without repeats", () => {
  assert.deepEqual(mergeDraftKeys(["reporting-period"], ["reporting-period"]), ["reporting-period"]);
  assert.deepEqual(mergeDraftKeys([], ["rename:abc"]), ["rename:abc"]);
  assert.deepEqual(mergeDraftKeys(["reporting-period"], ["create"]), ["reporting-period", "create"]);
  assert.deepEqual(mergeDraftKeys([], []), []);
  assert.equal(discardMessageFor(mergeDraftKeys(["reporting-period"], ["reporting-period"])), "Discard your unsaved reporting period change and continue?");
});

// #289: a deleted payment method takes its unsaved rename and archive drafts with it; any other save ends only its own draft.
test("deleting a payment method ends its drafts", () => {
  assert.deepEqual(draftKeysEndedBy("delete:abc"), ["rename:abc", "archive:abc"]);
  assert.deepEqual(draftKeysEndedBy("rename:abc"), ["rename:abc"]);
  assert.deepEqual(draftKeysEndedBy("reporting-period"), ["reporting-period"]);
});
