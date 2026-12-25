import assert from "node:assert/strict";
import test from "node:test";
import { isAddTransactionShortcut } from "../src/lib/shell/add-shortcut.ts";

const key = (overrides = {}) => ({ key: "n", code: "KeyN", ctrlKey: false, metaKey: false, altKey: true, shiftKey: false, repeat: false, ...overrides });
const open = { dialogOpen: false, editableTarget: false };

test("Alt+N opens Add transaction", () => {
  assert.equal(isAddTransactionShortcut(key(), open), true);
});

test("the key match is case-insensitive and also accepts the physical N key (macOS Option+N reports a dead key)", () => {
  assert.equal(isAddTransactionShortcut(key({ key: "N" }), open), true);
  assert.equal(isAddTransactionShortcut(key({ key: "Dead", code: "KeyN" }), open), true);
});

test("Alt is required; N alone and other letters do not trigger it", () => {
  assert.equal(isAddTransactionShortcut(key({ altKey: false }), open), false);
  assert.equal(isAddTransactionShortcut(key({ key: "k", code: "KeyK" }), open), false);
});

test("any other modifier stops it", () => {
  assert.equal(isAddTransactionShortcut(key({ ctrlKey: true }), open), false);
  assert.equal(isAddTransactionShortcut(key({ metaKey: true }), open), false);
  assert.equal(isAddTransactionShortcut(key({ shiftKey: true }), open), false);
});

test("a held key does not repeat the navigation", () => {
  assert.equal(isAddTransactionShortcut(key({ repeat: true }), open), false);
});

test("it does nothing while focus is in an input, textarea, select or contenteditable", () => {
  assert.equal(isAddTransactionShortcut(key(), { dialogOpen: false, editableTarget: true }), false);
});

test("it does nothing while a modal dialog or drawer is open", () => {
  assert.equal(isAddTransactionShortcut(key(), { dialogOpen: true, editableTarget: false }), false);
});
