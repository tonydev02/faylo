import { test } from "node:test";
import assert from "node:assert/strict";
import {
  applySavedAllowlist,
  assertSnapshotMatchesTarget,
  assertUuidOrNull,
  parseAllowlistOutput,
  runWithAllowlistRestore,
  snapshotPathFor,
} from "./browser/owner-allowlist.mjs";

const OWNER = "c3333333-3333-4333-8333-333333333333";
const PREVIOUS = "d4444444-4444-4444-8444-444444444444";
const TARGET = { projectId: "faylo-test", apiUrl: "http://127.0.0.1:56321" };
const SNAPSHOT = { version: 1, projectId: "faylo-test", apiUrl: "http://127.0.0.1:56321", ownerUserId: PREVIOUS, savedAt: "2026-12-18T00:00:00.000Z" };

test("parses the allowlist query output in array and rows forms", () => {
  assert.deepEqual(parseAllowlistOutput(JSON.stringify([{ owner_user_id: OWNER }])), { ownerUserId: OWNER });
  assert.deepEqual(parseAllowlistOutput(JSON.stringify({ rows: [{ owner_user_id: OWNER }] })), { ownerUserId: OWNER });
});

test("an empty allowlist parses to a null owner", () => {
  assert.deepEqual(parseAllowlistOutput("[]"), { ownerUserId: null });
  assert.deepEqual(parseAllowlistOutput(JSON.stringify({ rows: [] })), { ownerUserId: null });
});

test("rejects unexpected allowlist output instead of guessing", () => {
  assert.throws(() => parseAllowlistOutput("not json"));
  assert.throws(() => parseAllowlistOutput(JSON.stringify({ error: "x" })));
  assert.throws(() => parseAllowlistOutput(JSON.stringify([{ owner_user_id: OWNER }, { owner_user_id: PREVIOUS }])));
  assert.throws(() => parseAllowlistOutput(JSON.stringify([{ owner_user_id: 42 }])));
});

test("accepts a UUID or null and rejects anything else before any SQL is built", () => {
  assert.doesNotThrow(() => assertUuidOrNull(OWNER));
  assert.doesNotThrow(() => assertUuidOrNull(null));
  assert.throws(() => assertUuidOrNull("'); DROP TABLE private.owner_allowlist; --"), /UUID/);
  assert.throws(() => assertUuidOrNull(""), /UUID/);
  assert.throws(() => assertUuidOrNull(undefined), /UUID/);
});

test("snapshot files are keyed by project id and cannot escape the state directory", () => {
  assert.match(snapshotPathFor("faylo-test"), /owner-allowlist-faylo-test\.json$/);
  assert.throws(() => snapshotPathFor("../faylo"), /project id/);
  assert.throws(() => snapshotPathFor("faylo/../../x"), /project id/);
  assert.throws(() => snapshotPathFor(undefined), /project id/);
});

test("a snapshot matches only the same project id and API origin", () => {
  assert.doesNotThrow(() => assertSnapshotMatchesTarget(SNAPSHOT, TARGET));
  assert.throws(() => assertSnapshotMatchesTarget(SNAPSHOT, { ...TARGET, projectId: "faylo" }), /project/);
  assert.throws(() => assertSnapshotMatchesTarget(SNAPSHOT, { ...TARGET, apiUrl: "http://127.0.0.1:54321" }), /API/);
  assert.throws(() => assertSnapshotMatchesTarget({ ...SNAPSHOT, ownerUserId: undefined }, TARGET), /malformed/);
});

test("restore writes the saved owner only when the target matches", () => {
  const writes = [];
  assert.equal(applySavedAllowlist(SNAPSHOT, TARGET, (id) => writes.push(id)), true);
  assert.deepEqual(writes, [PREVIOUS]);
});

test("restore refuses a mismatched target and writes nothing", () => {
  const writes = [];
  assert.throws(() => applySavedAllowlist(SNAPSHOT, { ...TARGET, projectId: "faylo" }, (id) => writes.push(id)));
  assert.throws(() => applySavedAllowlist(SNAPSHOT, { ...TARGET, apiUrl: "http://127.0.0.1:54321" }, (id) => writes.push(id)));
  assert.deepEqual(writes, []);
});

test("restore rejects a corrupted owner value before writing", () => {
  const writes = [];
  assert.throws(() => applySavedAllowlist({ ...SNAPSHOT, ownerUserId: "x'; --" }, TARGET, (id) => writes.push(id)), /UUID/);
  assert.deepEqual(writes, []);
});

test("a null saved owner is restored as an empty allowlist", () => {
  const writes = [];
  applySavedAllowlist({ ...SNAPSHOT, ownerUserId: null }, TARGET, (id) => writes.push(id));
  assert.deepEqual(writes, [null]);
});

test("a failing restore does not hide the original setup error", async () => {
  const setupError = new Error("sign-in failed");
  const restoreError = new Error("restore failed");
  await assert.rejects(
    runWithAllowlistRestore(async () => { throw setupError; }, async () => { throw restoreError; }),
    (error) => error instanceof AggregateError && error.errors[0] === setupError && error.errors[1] === restoreError,
  );
});

test("a successful restore rethrows the original setup error unchanged", async () => {
  const setupError = new Error("sign-in failed");
  let restored = false;
  await assert.rejects(
    runWithAllowlistRestore(async () => { throw setupError; }, async () => { restored = true; }),
    (error) => error === setupError,
  );
  assert.equal(restored, true);
});

test("setup success returns the task result without restoring", async () => {
  let restored = false;
  assert.equal(await runWithAllowlistRestore(async () => "ok", async () => { restored = true; }), "ok");
  assert.equal(restored, false);
});
