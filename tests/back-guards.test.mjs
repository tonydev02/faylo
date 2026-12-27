import assert from "node:assert/strict";
import test from "node:test";
import { createBackGuards } from "../src/lib/shell/back-guards.ts";

// A fake history: `go` moves the current entry and fires what the browser fires. A return waits until `settle` runs it.
function fake({ api = true, start = "b" } = {}) {
  const calls = [];
  let current = start;
  const guards = createBackGuards({
    currentKey: () => (api ? current : null),
    returnTo: (key) => {
      calls.push(`to ${key}`);
      return new Promise((resolve, reject) => { calls.last = { key, resolve, reject }; });
    },
    forward: () => calls.push("forward"),
  });
  const go = (key) => {
    const from = current;
    current = key;
    if (api) guards.entryChanged(from);
    let stopped = false;
    guards.popState({ stopImmediatePropagation: () => { stopped = true; } });
    return stopped;
  };
  return { guards, calls, go };
}

test("no draft: the move goes through", () => {
  const { guards, calls, go } = fake();
  guards.add(() => false);
  assert.equal(go("a"), false);
  assert.deepEqual(calls, []);
});

test("a declined Back, Forward or jump returns to the entry it left, once", () => {
  for (const target of ["a", "c", "far"]) {
    const { guards, calls, go } = fake();
    let asked = 0;
    guards.add(() => { asked += 1; return true; });
    assert.equal(go(target), true);
    assert.deepEqual([...calls], ["to b"]);
    assert.equal(go("b"), false, "the router sees the return");
    assert.equal(asked, 1);
    assert.equal(go(target), true, "the next move asks again");
    assert.equal(asked, 2);
  }
});

test("a second press during the return does not ask again and still returns", () => {
  const { guards, calls, go } = fake();
  let asked = 0;
  guards.add(() => { asked += 1; return true; });
  go("a");
  assert.equal(go("z"), true);
  assert.deepEqual([...calls], ["to b", "to b"]);
  assert.equal(go("b"), false);
  assert.equal(asked, 1);
});

test("the first guard that stays ends the question; an accepted guard lets the next one ask", () => {
  const { guards, go } = fake();
  const asked = [];
  guards.add(() => { asked.push(1); return false; });
  guards.add(() => { asked.push(2); return true; });
  guards.add(() => { asked.push(3); return true; });
  assert.equal(go("a"), true);
  assert.deepEqual(asked, [1, 2]);
});

test("a removed guard is not asked", () => {
  const { guards, go } = fake();
  const remove = guards.add(() => true);
  remove();
  assert.equal(go("a"), false);
});

test("an entry that no longer exists ends the return; an interrupted return does not", async () => {
  for (const [name, asksAgain] of [["InvalidStateError", 2], ["AbortError", 1]]) {
    const { guards, calls, go } = fake();
    let asked = 0;
    guards.add(() => { asked += 1; return true; });
    go("a");
    calls.last.reject(Object.assign(new Error(name), { name }));
    await new Promise((resolve) => setImmediate(resolve));
    go("z");
    assert.equal(asked, asksAgain, name);
  }
});

test("without the Navigation API a declined Back goes one step forward", () => {
  const { guards, calls, go } = fake({ api: false });
  let asked = 0;
  guards.add(() => { asked += 1; return true; });
  assert.equal(go("a"), true);
  assert.deepEqual([...calls], ["forward"]);
  assert.equal(go("b"), false);
  assert.equal(asked, 1);
});
