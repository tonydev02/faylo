import assert from "node:assert/strict";
import test from "node:test";
import { CLOSED_NOTES, reduceNotes } from "../src/lib/dashboard/net-worth-notes.ts";

function run(events, start = CLOSED_NOTES) {
  return events.reduce(reduceNotes, start);
}

test("a mouse hover opens the notes box, and it closes once the grace period ends after the pointer leaves", () => {
  assert.equal(run([{ type: "pointerEnter" }]).open, true);
  assert.equal(run([{ type: "pointerEnter" }, { type: "pointerLeave" }]).open, true, "still open during the grace period");
  assert.equal(run([{ type: "pointerEnter" }, { type: "pointerLeave" }, { type: "hoverEnd" }]).open, false);
});

test("moving from the button onto the box cancels the pending close", () => {
  const state = run([{ type: "pointerEnter" }, { type: "pointerLeave" }, { type: "pointerEnter" }, { type: "hoverEnd" }]);
  assert.equal(state.open, true);
});

test("a click pins the box open, so leaving and the grace period end keep it open", () => {
  const pinned = run([{ type: "pointerEnter" }, { type: "buttonClick" }, { type: "pointerLeave" }, { type: "hoverEnd" }]);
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

// #135: keyboard focus on the ⚠ button opens the box (the ticket's hover, focus or tap); blur closes it unless pinned.
test("keyboard focus opens the box, and blur closes it", () => {
  assert.equal(run([{ type: "focus" }]).open, true);
  assert.equal(run([{ type: "focus" }, { type: "blur" }]).open, false);
});

test("blur keeps a pinned box open, and keeps it open while the pointer is over the button", () => {
  assert.equal(run([{ type: "focus" }, { type: "buttonClick" }, { type: "blur" }]).open, true);
  assert.equal(run([{ type: "pointerEnter" }, { type: "focus" }, { type: "blur" }]).open, true);
});

test("Escape closes the box and keeps the button focused: focus alone does not reopen it", () => {
  const closed = run([{ type: "focus" }, { type: "escape" }]);
  assert.equal(closed.open, false);
  assert.equal(reduceNotes(closed, { type: "focus" }).open, false, "still focused, so no reopen");
  assert.equal(run([{ type: "focus" }, { type: "escape" }, { type: "blur" }, { type: "focus" }]).open, true, "leaving and returning reopens");
});

test("a mouse click after focus pins the box; a second click closes it", () => {
  assert.equal(run([{ type: "focus" }, { type: "buttonClick" }]).pinned, true);
  assert.equal(run([{ type: "focus" }, { type: "buttonClick" }, { type: "buttonClick" }]).open, false);
});

test("a tap on a phone (focus, then click) opens and pins; the second tap closes", () => {
  assert.equal(run([{ type: "focus" }, { type: "buttonClick" }]).open, true);
  assert.equal(run([{ type: "focus" }, { type: "buttonClick" }, { type: "buttonClick" }]).open, false);
});
