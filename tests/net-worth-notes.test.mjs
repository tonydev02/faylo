import assert from "node:assert/strict";
import test from "node:test";
import { CLOSED_NOTES, reduceNotes } from "../src/lib/dashboard/net-worth-notes.ts";

function run(events, start = CLOSED_NOTES) {
  return events.reduce(reduceNotes, start);
}

test("a mouse hover opens the notes box and leaving the wrapper closes it", () => {
  const hovered = run([{ type: "pointerEnter" }]);
  assert.equal(hovered.open, true);
  assert.equal(run([{ type: "pointerEnter" }, { type: "pointerLeave" }]).open, false);
});

test("a click pins the box open, so leaving the wrapper keeps it open", () => {
  const pinned = run([{ type: "pointerEnter" }, { type: "buttonClick" }, { type: "pointerLeave" }]);
  assert.equal(pinned.open, true);
  assert.equal(pinned.pinned, true);
});

test("a tap without hover toggles the box: first tap opens and pins, second closes", () => {
  const opened = run([{ type: "buttonClick" }]);
  assert.equal(opened.open, true);
  assert.equal(run([{ type: "buttonClick" }, { type: "buttonClick" }]).open, false);
});

test("a second click on a pinned box closes it and hover does not reopen it until the pointer leaves", () => {
  const closed = run([{ type: "pointerEnter" }, { type: "buttonClick" }, { type: "buttonClick" }]);
  assert.equal(closed.open, false);
  assert.equal(reduceNotes(closed, { type: "pointerEnter" }).open, false, "still hovering, so no reopen");
  const afterLeave = run([{ type: "pointerEnter" }, { type: "buttonClick" }, { type: "buttonClick" }, { type: "pointerLeave" }, { type: "pointerEnter" }]);
  assert.equal(afterLeave.open, true, "a fresh hover after leaving reopens the box");
});

test("Escape closes an open box, pinned or hover-opened", () => {
  assert.equal(run([{ type: "buttonClick" }, { type: "escape" }]).open, false);
  assert.equal(run([{ type: "pointerEnter" }, { type: "escape" }]).open, false);
});

test("Escape on a closed box changes nothing", () => {
  assert.deepEqual(reduceNotes(CLOSED_NOTES, { type: "escape" }), CLOSED_NOTES);
});

test("an outside click closes an open box and leaves a closed one alone", () => {
  assert.equal(run([{ type: "buttonClick" }, { type: "outsideClick" }]).open, false);
  assert.deepEqual(reduceNotes(CLOSED_NOTES, { type: "outsideClick" }), CLOSED_NOTES);
});
