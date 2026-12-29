import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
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
  assert.equal(readdirSync(folder).length, 3);
});

test("copies stay when the storage repository loses them, and expire by their own age (#247)", (t) => {
  const { folder, remote, store } = setup(t);
  for (const age of [8, 7, 6, 5, 4, 3, 2, 1]) store(age);
  pullBackups({ remote, folder, now });
  git(remote, "update-ref", "-d", "refs/heads/backup/20270323T181700Z");
  pullBackups({ remote, folder, now });
  assert.ok(readdirSync(folder).includes("faylo-20270323T181700Z.tar.age"));
  assert.equal(pullBackups({ remote, folder, now: new Date(now.getTime() + 60 * day) }).removed, 1);
  assert.equal(readdirSync(folder).length, 7);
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
  const pull = () => spawnSync(process.execPath, [fileURLToPath(new URL("../scripts/backup/pull.mjs", import.meta.url))], {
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
