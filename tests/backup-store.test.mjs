import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { backupStamp, fileNameFor } from "../scripts/backup/lib.mjs";
import { assertPrivate, readBackupFolder, storeBackup } from "../scripts/backup/store.mjs";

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
    return storeBackup({ file, remote, now: date, emptyTables: [], ...options });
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
  assert.throws(() => storeBackup({ file, remote: path.join(folder, "missing.git"), now, emptyTables: [] }), (error) => {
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

const ACCOUNTS = "public.accounts";
const TRANSACTIONS = "public.transactions";

test("tables without rows may stay empty or fill up (#270)", (t) => {
  const { remote, store } = setup(t);
  store(new Date(now - 3 * day), 1000, { emptyTables: [ACCOUNTS, TRANSACTIONS] });
  store(new Date(now - 2 * day), 1000, { emptyTables: [ACCOUNTS, TRANSACTIONS] });
  store(new Date(now - day), 1000, { emptyTables: [TRANSACTIONS] });
  store(now, 1000);
  assert.equal(git(remote, "show", "backup/20270330T181700Z:empty-tables.txt"), TRANSACTIONS);
  assert.equal(git(remote, "ls-tree", "--name-only", "backup/20270331T181700Z"), "faylo-20270331T181700Z.tar.age");
});

test("a table that held rows in the last backup may not be empty now, unless accepted (#270)", (t) => {
  const { remote, store } = setup(t);
  store(new Date(now - 2 * day), 1000, { emptyTables: [ACCOUNTS, TRANSACTIONS] });
  store(new Date(now - day), 1000, { emptyTables: [TRANSACTIONS] });
  // An older backup in which it was empty does not count: only the last one does.
  assert.throws(() => store(now, 1000, { emptyTables: [ACCOUNTS, TRANSACTIONS] }), /held rows in the last backup is empty now\. Nothing was stored/);
  assert.equal(branches(remote).length, 3);
  store(now, 1000, { emptyTables: [ACCOUNTS, TRANSACTIONS], acceptSmaller: true });
  assert.equal(branches(remote).length, 4);
});

test("after a backup with rows everywhere, no table may be empty (#270)", (t) => {
  const { remote, store } = setup(t);
  store(new Date(now - day), 1000);
  assert.throws(() => store(now, 1000, { emptyTables: [TRANSACTIONS] }), /held rows in the last backup/);
  assert.equal(branches(remote).length, 2);
});

test("the store step reads one backup and the list of empty tables (#270)", (t) => {
  const { folder } = setup(t);
  const output = path.join(folder, "output");
  mkdirSync(output);
  assert.throws(() => readBackupFolder(output), /no backup file/);
  writeFileSync(path.join(output, "empty-tables.txt"), `${ACCOUNTS}\n${TRANSACTIONS}\n`);
  assert.throws(() => readBackupFolder(output), /no backup file/);
  const file = path.join(output, "faylo-20270331T181700Z.tar.age");
  writeFileSync(file, "x");
  assert.deepEqual(readBackupFolder(output), { file, emptyTables: [ACCOUNTS, TRANSACTIONS] });
  rmSync(path.join(output, "empty-tables.txt"));
  assert.deepEqual(readBackupFolder(output), { file, emptyTables: [] });
});

test("a store step without the list of empty tables stores nothing (#270)", (t) => {
  const { folder, remote } = setup(t);
  const file = path.join(folder, fileNameFor(backupStamp(now)));
  writeFileSync(file, "age-encryption.org/v1\nx");
  assert.throws(() => storeBackup({ file, remote, now }), /list of empty tables is missing/);
  assert.deepEqual(branches(remote), ["main"]);
});

test("a list with other names excuses no table (#270)", (t) => {
  const { remote, store } = setup(t);
  store(new Date(now - day), 1000, { emptyTables: ["public.accounts_old", "private.owner_allowlist", ""] });
  assert.throws(() => store(now, 1000, { emptyTables: [ACCOUNTS] }), /held rows in the last backup/);
  assert.equal(branches(remote).length, 2);
});

test("an accepted empty table is the new normal for the next night (#270)", (t) => {
  const { remote, store } = setup(t);
  store(new Date(now - 2 * day), 1000);
  store(new Date(now - day), 1000, { emptyTables: [TRANSACTIONS], acceptSmaller: true });
  store(now, 1000, { emptyTables: [TRANSACTIONS] });
  assert.throws(() => store(new Date(now.getTime() + day), 1000, { emptyTables: [ACCOUNTS, TRANSACTIONS] }), /held rows in the last backup/);
  assert.equal(branches(remote).length, 4);
});
