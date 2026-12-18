import assert from "node:assert/strict";
import test from "node:test";
import { isSearchShortcut } from "../src/lib/shell/search-shortcut.ts";

const key = (overrides = {}) => ({ key: "k", ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...overrides });
const mac = { isMac: true, dialogOpen: false };
const other = { isMac: false, dialogOpen: false };

test("Command+K opens search on macOS", () => {
  assert.equal(isSearchShortcut(key({ metaKey: true }), mac), true);
});

test("Ctrl+K opens search on Windows and Linux", () => {
  assert.equal(isSearchShortcut(key({ ctrlKey: true }), other), true);
});

test("the platform's shortcut key is the only one that opens search", () => {
  assert.equal(isSearchShortcut(key({ ctrlKey: true }), mac), false, "Ctrl+K stays native on macOS (text-field kill-line)");
  assert.equal(isSearchShortcut(key({ metaKey: true }), other), false, "Meta+K is not the shortcut off macOS");
});

test("the key match is case-insensitive", () => {
  assert.equal(isSearchShortcut(key({ key: "K", ctrlKey: true }), other), true);
});

test("plain K, other keys and Alt/Shift combinations do not trigger search", () => {
  assert.equal(isSearchShortcut(key({}), other), false);
  assert.equal(isSearchShortcut(key({ key: "j", ctrlKey: true }), other), false);
  assert.equal(isSearchShortcut(key({ ctrlKey: true, altKey: true }), other), false);
  assert.equal(isSearchShortcut(key({ metaKey: true, shiftKey: true }), mac), false);
});

test("the shortcut does nothing while a modal dialog is open", () => {
  assert.equal(isSearchShortcut(key({ metaKey: true }), { isMac: true, dialogOpen: true }), false);
  assert.equal(isSearchShortcut(key({ ctrlKey: true }), { isMac: false, dialogOpen: true }), false);
});
