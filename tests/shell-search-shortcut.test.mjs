import assert from "node:assert/strict";
import test from "node:test";
import { isSearchShortcut } from "../src/lib/shell/search-shortcut.ts";

const key = (overrides) => ({ key: "k", ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...overrides });

test("Ctrl+K and Command+K open search", () => {
  assert.equal(isSearchShortcut(key({ ctrlKey: true })), true);
  assert.equal(isSearchShortcut(key({ metaKey: true })), true);
});

test("the shortcut is case-insensitive for the key", () => {
  assert.equal(isSearchShortcut(key({ key: "K", ctrlKey: true })), true);
});

test("plain K, other keys and modifier combinations do not trigger search", () => {
  assert.equal(isSearchShortcut(key({})), false);
  assert.equal(isSearchShortcut(key({ key: "j", ctrlKey: true })), false);
  assert.equal(isSearchShortcut(key({ ctrlKey: true, altKey: true })), false);
  assert.equal(isSearchShortcut(key({ metaKey: true, shiftKey: true })), false);
});
