import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { backupStamp, fileNameFor } from "../scripts/backup/lib.mjs";
import { assertPrivate, storeBackup } from "../scripts/backup/store.mjs";

const day = 24 * 60 * 60 * 1000;
const now = new Date("2027-03-31T18:17:00Z");
const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
const branches = (remote) => git(remote, "for-each-ref", "--format=%(refname:short)", "refs/heads").split("\n").sort();

function setup(t, { main = true } = {}) {
  const folder = mkdtempSync(path.join(tmpdir(), "faylo-store-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const remote = path.join(folder, "remote.git");
  git(folder, "init", "--quiet", "--bare", "--initial-branch=main", remote);
  if (main) {
    const tree = git(remote, "hash-object", "-t", "tree", "-w", "/dev/null");
    const commit = git(remote, "-c", "user.name=Test", "-c", "user.email=test@local.test", "commit-tree", tree, "-m", "Start");
    git(remote, "update-ref", "refs/heads/main", commit);
  }
  const store = (date, size, options = {}) => {
    const file = path.join(folder, fileNameFor(backupStamp(date)));
    writeFileSync(file, Buffer.concat([Buffer.from("age-encryption.org/v1\n"), Buffer.alloc(size, 7)]));
    return storeBackup({ file, remote, now: date, ...options });
  };
  return { folder, remote, store };
}

test("each backup is its own branch with one commit and one file (#247)", (t) => {
  const { remote, store } = setup(t);
  store(new Date(now - day), 1000);
  store(now, 1100);
  assert.deepEqual(branches(remote), ["backup/20270330T181700Z", "backup/20270331T181700Z", "main"]);
  assert.equal(git(remote, "rev-list", "--count", "backup/20270331T181700Z"), "1");
  assert.equal(git(remote, "ls-tree", "--name-only", "backup/20270331T181700Z"), "faylo-20270331T181700Z.tar.age");
  assert.equal(git(remote, "cat-file", "-s", "backup/20270331T181700Z:faylo-20270331T181700Z.tar.age"), "1122");
});

test("expired branches go, other branches stay (#247)", (t) => {
  const { remote, store } = setup(t);
  for (let age = 34; age >= 1; age -= 1) store(new Date(now - age * day), 1000);
  const result = store(now, 1000);
  const left = branches(remote);
  assert.equal(left.length, 32);
  assert.equal(left[0], "backup/20270301T181700Z");
  assert.ok(left.includes("main"));
  assert.equal(result.kept, 31);
});

test("a backup of less than half the last size is refused unless accepted (#247)", (t) => {
  const { remote, store } = setup(t);
  store(new Date(now - day), 10_000);
  assert.throws(() => store(now, 4000), /less than half/);
  assert.equal(branches(remote).length, 2);
  store(now, 4000, { acceptSmaller: true });
  assert.equal(branches(remote).length, 3);
});

test("a repository without a main branch or out of reach fails without details (#247)", (t) => {
  const { folder, store } = setup(t, { main: false });
  assert.throws(() => store(now, 1000), /no main branch/);
  const file = path.join(folder, fileNameFor(backupStamp(now)));
  assert.throws(() => storeBackup({ file, remote: path.join(folder, "missing.git"), now }), (error) => {
    assert.match(error.message, /storage repository/);
    assert.equal(error.message.includes(folder), false);
    return true;
  });
});

test("a file that is not encrypted is never stored (#247)", (t) => {
  const { folder, remote } = setup(t);
  const file = path.join(folder, fileNameFor(backupStamp(now)));
  writeFileSync(file, "PGDMP plain dump");
  assert.throws(() => storeBackup({ file, remote, now }), /not encrypted/);
  assert.deepEqual(branches(remote), ["main"]);
});

test("a storage repository that strangers can see is refused (#247)", async () => {
  await assert.rejects(assertPrivate("someone/storage", async () => ({ status: 200 })), /public/);
  await assert.doesNotReject(assertPrivate("someone/storage", async () => ({ status: 404 })));
  await assert.rejects(assertPrivate("someone/storage", async () => ({ status: 403 })), /could not be confirmed/);
  await assert.rejects(assertPrivate("someone/storage", async () => { throw new Error("offline"); }), /could not be confirmed/);
  await assert.rejects(assertPrivate("https://example.invalid/x", async () => ({ status: 404 })), /owner\/name/);
});

test("a clock far in the future cannot remove the newest seven (#247)", (t) => {
  const { remote, store } = setup(t);
  for (let age = 10; age >= 1; age -= 1) store(new Date(now - age * day), 1000);
  store(new Date(now.getTime() + 400 * day), 1000);
  assert.equal(branches(remote).filter((name) => name.startsWith("backup/")).length, 7);
});
