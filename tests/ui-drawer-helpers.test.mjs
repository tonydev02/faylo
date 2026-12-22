import assert from "node:assert/strict";
import test from "node:test";
import { createScrollLock } from "../src/lib/ui/scroll-lock.ts";
import { pickFocusReturnTarget } from "../src/lib/ui/focus-return.ts";

function fakeTarget(overflow = "auto") {
  return { style: { overflow } };
}

test("the first lock hides overflow and the last unlock restores the original value", () => {
  const target = fakeTarget("auto");
  const lock = createScrollLock(target);
  lock.lock();
  assert.equal(target.style.overflow, "hidden");
  lock.unlock();
  assert.equal(target.style.overflow, "auto");
});

test("stacked locks keep the page locked until the last one is released", () => {
  const target = fakeTarget("auto");
  const lock = createScrollLock(target);
  lock.lock();
  lock.lock();
  lock.unlock();
  assert.equal(target.style.overflow, "hidden", "one lock still holds the page");
  lock.unlock();
  assert.equal(target.style.overflow, "auto");
});

test("an unlock without a lock does nothing and does not corrupt the count", () => {
  const target = fakeTarget("scroll");
  const lock = createScrollLock(target);
  lock.unlock();
  assert.equal(target.style.overflow, "scroll");
  lock.lock();
  lock.unlock();
  assert.equal(target.style.overflow, "scroll");
});

test("focus returns to the element that was focused when the drawer opened", () => {
  const body = { isConnected: true, name: "body" };
  const opener = { isConnected: true, name: "opener" };
  assert.equal(pickFocusReturnTarget(opener, body, null), opener);
});

test("on a browser that does not focus buttons on click, the last pressed control is used", () => {
  const body = { isConnected: true, name: "body" };
  const pressed = { isConnected: true, name: "pressed" };
  assert.equal(pickFocusReturnTarget(body, body, pressed), pressed);
});

test("a removed opener is skipped without throwing", () => {
  const body = { isConnected: true, name: "body" };
  const removed = { isConnected: false, name: "removed" };
  assert.equal(pickFocusReturnTarget(removed, body, null), null);
  assert.equal(pickFocusReturnTarget(body, body, removed), null);
});

test("with nothing to return to, focus return does nothing", () => {
  const body = { isConnected: true, name: "body" };
  assert.equal(pickFocusReturnTarget(null, body, null), null);
  assert.equal(pickFocusReturnTarget(body, body, null), null);
});
