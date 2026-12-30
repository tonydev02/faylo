import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { backupStamp, fileNameFor } from "../scripts/backup/lib.mjs";
import { pullBackups } from "../scripts/backup/pull.mjs";
import { storeBackup } from "../scripts/backup/store.mjs";

const day = 24 * 60 * 60 * 1000;
const now = new Date("2027-03-31T18:17:00Z");
const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
const script = fileURLToPath(new URL("../scripts/backup/pull.mjs", import.meta.url));
// The command's own list of what it copied (#276). Every other name in the folder counts.
const LIST = ".copied-by-faylo";
const files = (folder) => readdirSync(folder).filter((name) => name !== LIST).sort();
const later = new Date(now.getTime() + 60 * day);

function setup(t) {
  const root = mkdtempSync(path.join(tmpdir(), "faylo-pull-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const remote = path.join(root, "remote.git");
  git(root, "init", "--quiet", "--bare", "--initial-branch=main", remote);
  const tree = git(remote, "hash-object", "-t", "tree", "-w", "/dev/null");
  git(remote, "update-ref", "refs/heads/main", git(remote, "-c", "user.name=Test", "-c", "user.email=test@local.test", "commit-tree", tree, "-m", "Start"));
  const store = (age) => {
    const date = new Date(now - age * day);
    const file = path.join(root, fileNameFor(backupStamp(date)));
    writeFileSync(file, Buffer.concat([Buffer.from("age-encryption.org/v1\n"), Buffer.from([0, 13, 10, 255]), Buffer.alloc(1000, age)]));
    storeBackup({ file, remote, now: date, emptyTables: [] });
  };
  return { folder: path.join(root, "copies"), remote, store };
}

test("new backups are copied once, byte for byte (#247)", (t) => {
  const { folder, remote, store } = setup(t);
  store(2);
  store(1);
  assert.deepEqual(pullBackups({ remote, folder, now }), { copied: 2, removed: 0, newest: "20270330T181700Z" });
  assert.equal(statSync(path.join(folder, "faylo-20270330T181700Z.tar.age")).size, 1026);
  assert.equal(statSync(folder).mode & 0o777, 0o700);
  assert.equal(pullBackups({ remote, folder, now }).copied, 0);
  store(0);
  assert.equal(pullBackups({ remote, folder, now }).copied, 1);
  assert.equal(files(folder).length, 3);
});

test("copies stay when the storage repository loses them, and expire by their own age (#247)", (t) => {
  const { folder, remote, store } = setup(t);
  for (const age of [8, 7, 6, 5, 4, 3, 2, 1]) store(age);
  pullBackups({ remote, folder, now });
  git(remote, "update-ref", "-d", "refs/heads/backup/20270323T181700Z");
  pullBackups({ remote, folder, now });
  assert.ok(readdirSync(folder).includes("faylo-20270323T181700Z.tar.age"));
  assert.equal(pullBackups({ remote, folder, now: new Date(now.getTime() + 60 * day) }).removed, 1);
  assert.equal(files(folder).length, 7);
});

test("a file the command did not copy is never removed, whatever its name (#276)", (t) => {
  const { folder, remote, store } = setup(t);
  for (const age of [9, 8, 7, 6, 5, 4, 3, 2, 1]) store(age);
  mkdirSync(folder);
  const foreign = {
    "faylo-20261226T090000Z.tar.age": "made by hand",
    "faylo-20270323T181700Z.tar.age": "made by hand, with the name of a stored backup",
    "notes.txt": "a note",
  };
  for (const [name, text] of Object.entries(foreign)) writeFileSync(path.join(folder, name), text);
  assert.deepEqual(pullBackups({ remote, folder, now }), { copied: 8, removed: 0, newest: "20270330T181700Z" });
  // Its own expired copy still goes. The foreign files are older or as old, and stay.
  assert.equal(pullBackups({ remote, folder, now: later }).removed, 1);
  assert.equal(existsSync(path.join(folder, "faylo-20270322T181700Z.tar.age")), false);
  assert.equal(files(folder).length, 7 + 3);
  for (const [name, text] of Object.entries(foreign)) assert.equal(readFileSync(path.join(folder, name), "utf8"), text, name);
});

test("the newest seven are counted among the command's own copies only (#276)", (t) => {
  const { folder, remote, store } = setup(t);
  for (const age of [8, 7, 6, 5, 4, 3, 2, 1]) store(age);
  pullBackups({ remote, folder, now });
  // Newer than every copy: it must not take one of the seven places.
  writeFileSync(path.join(folder, "faylo-20270401T090000Z.tar.age"), "made by hand");
  assert.equal(pullBackups({ remote, folder, now: later }).removed, 1);
  assert.equal(files(folder).length, 7 + 1);
});

test("a copied file that was replaced by another one is not removed (#276)", (t) => {
  const { folder, remote, store } = setup(t);
  for (const age of [8, 7, 6, 5, 4, 3, 2, 1]) store(age);
  pullBackups({ remote, folder, now });
  const replaced = path.join(folder, "faylo-20270323T181700Z.tar.age");
  writeFileSync(replaced, "made by hand");
  assert.equal(pullBackups({ remote, folder, now: later }).removed, 0);
  assert.equal(readFileSync(replaced, "utf8"), "made by hand");
});

test("without a readable list of its copies the command removes nothing (#276)", (t) => {
  const { folder, remote, store } = setup(t);
  for (const age of [8, 7, 6, 5, 4, 3, 2, 1]) store(age);
  pullBackups({ remote, folder, now });
  rmSync(path.join(folder, LIST), { force: true });
  assert.equal(pullBackups({ remote, folder, now: later }).removed, 0);
  writeFileSync(path.join(folder, LIST), `faylo-20270323T181700Z.tar.age\n${"0".repeat(64)}  ../faylo-20270323T181700Z.tar.age\n`);
  assert.equal(pullBackups({ remote, folder, now: later }).removed, 0);
  assert.equal(files(folder).length, 8);
});

test("without a named folder the command starts no program and touches no folder (#276)", (t) => {
  const { folder } = setup(t);
  const home = path.dirname(folder);
  const bin = path.join(home, "bin");
  const log = path.join(home, "calls.log");
  mkdirSync(bin);
  writeFileSync(path.join(bin, "git"), `#!/bin/sh\necho "git $*" >> "${log}"\nexit 1\n`);
  chmodSync(path.join(bin, "git"), 0o700);
  mkdirSync(path.join(home, "faylo-backups"));
  writeFileSync(path.join(home, "faylo-backups/faylo-20261226T090000Z.tar.age"), "made by hand");
  const before = readdirSync(home).sort();
  const pull = (extra) => spawnSync(process.execPath, [script], {
    encoding: "utf8", env: { PATH: bin, HOME: home, FAYLO_BACKUP_REMOTE: "https://example.invalid/storage.git", ...extra },
  });
  for (const extra of [{}, { FAYLO_BACKUP_FOLDER: "" }, { FAYLO_BACKUP_FOLDER: " " }]) {
    const { status, stderr } = pull(extra);
    assert.equal(existsSync(log), false, "no program was started");
    assert.equal(status, 1);
    assert.match(stderr, /FAYLO_BACKUP_FOLDER=~\/faylo-online-backups in front of the command\. Nothing was copied or removed\./);
    assert.deepEqual(readdirSync(home).sort(), before);
    assert.deepEqual(readdirSync(path.join(home, "faylo-backups")), ["faylo-20261226T090000Z.tar.age"]);
  }
  // Proof that the stand-in records: an empty log is also what a stand-in that cannot run leaves.
  assert.equal(pull({ FAYLO_BACKUP_FOLDER: folder }).status, 1);
  assert.match(readFileSync(log, "utf8"), /^git init --quiet\n$/);
});

test("a folder inside the code repository is refused (#247)", (t) => {
  const { remote } = setup(t);
  const inside = path.join(path.dirname(fileURLToPath(import.meta.url)), "copies");
  assert.throws(() => pullBackups({ remote, folder: inside, now }), /outside the code repository/);
});

test("the copy script fails loudly when no backup is newer than two days (#247)", (t) => {
  const { folder, remote } = setup(t);
  const add = (date) => {
    const file = path.join(path.dirname(folder), fileNameFor(backupStamp(date)));
    writeFileSync(file, Buffer.concat([Buffer.from("age-encryption.org/v1\n"), Buffer.alloc(1000, 1)]));
    storeBackup({ file, remote, now: date, emptyTables: [] });
  };
  const pull = () => spawnSync(process.execPath, [script], {
    encoding: "utf8", env: { PATH: process.env.PATH, HOME: path.dirname(folder), FAYLO_BACKUP_REMOTE: remote, FAYLO_BACKUP_FOLDER: folder },
  });
  add(new Date(Date.now() - 3 * day));
  const stale = pull();
  assert.equal(stale.status, 1);
  assert.match(stale.stderr, /no backup from the last two days/);
  add(new Date(Date.now() + 5 * day));
  assert.equal(pull().status, 1, "a backup from the future is not a recent one");
  add(new Date());
  assert.equal(pull().status, 0);
});
