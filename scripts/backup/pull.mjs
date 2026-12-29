// Copies new encrypted backups from the private storage repository to this PC (#247). It never decrypts.
// It uses the owner's own GitHub sign-in on this PC. Safe to run again at any time.
// FAYLO_BACKUP_FOLDER=~/faylo-online-backups FAYLO_BACKUP_REMOTE=<address of the storage repository> node scripts/backup/pull.mjs
// Both are required. A default folder could be one that holds other backups (#276).
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { BackupError, BRANCH_PREFIX, expiredBackups, fileNameFor, hasAgeHeader, runMain, sha256File, stampDate } from "./lib.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const STALE_AFTER = 48 * 60 * 60 * 1000;
// What this command copied into a folder: fingerprint and file name, one per line. Only these files may be removed.
// A backup made by hand can have the same kind of name (#276).
const COPIED_LIST = ".copied-by-faylo";

// A line that cannot be read is left out, so its file is kept.
function readCopied(list) {
  const lines = existsSync(list) ? readFileSync(list, "utf8").split("\n") : [];
  return new Map(lines.map((line) => /^([0-9a-f]{64}) {2}faylo-(.+)\.tar\.age$/.exec(line))
    .filter((match) => match && stampDate(match[2])).map(([, sha256, stamp]) => [stamp, sha256]));
}

function writeCopied(list, copies) {
  writeFileSync(`${list}.part`, [...copies].map(([stamp, sha256]) => `${sha256}  ${fileNameFor(stamp)}\n`).join(""), { mode: 0o600 });
  renameSync(`${list}.part`, list);
}

export function pullBackups({ remote, folder, now = new Date() }) {
  const target = path.resolve(folder);
  if (target === repoRoot || target.startsWith(`${repoRoot}${path.sep}`)) throw new BackupError("Choose a folder outside the code repository.");
  mkdirSync(target, { recursive: true });
  chmodSync(target, 0o700);
  const work = mkdtempSync(path.join(tmpdir(), "faylo-pull-"));
  const git = (...args) => {
    const result = spawnSync("git", args, { cwd: work, maxBuffer: 128 * 1024 * 1024, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
    if (result.error || result.status !== 0) throw new BackupError("The storage repository could not be read. Check the address and your GitHub sign-in on this PC.");
    return result.stdout;
  };
  try {
    git("init", "--quiet");
    const stamps = git("ls-remote", "--heads", remote, `refs/heads/${BRANCH_PREFIX}*`).toString("utf8").split("\n").filter(Boolean)
      .map((line) => line.split("\t")[1].slice(`refs/heads/${BRANCH_PREFIX}`.length)).filter(stampDate).sort();
    const list = path.join(target, COPIED_LIST);
    const copies = readCopied(list);
    let copied = 0;
    for (const stamp of stamps) {
      const file = path.join(target, fileNameFor(stamp));
      if (existsSync(file) || expiredBackups([...stamps], now).includes(stamp)) continue;
      git("fetch", "--quiet", "--depth=1", remote, `refs/heads/${BRANCH_PREFIX}${stamp}`);
      const partial = path.join(work, "partial");
      writeFileSync(partial, git("show", `FETCH_HEAD:${fileNameFor(stamp)}`));
      if (!hasAgeHeader(partial)) throw new BackupError(`The stored backup ${stamp} is not an age file.`);
      // Written next to its place first, so a stop halfway never leaves a short file with a good name.
      writeFileSync(`${file}.part`, git("show", `FETCH_HEAD:${fileNameFor(stamp)}`), { mode: 0o600 });
      renameSync(`${file}.part`, file);
      // Listed after the copy: a stop in between keeps a file for ever, and never removes a wrong one.
      copies.set(stamp, sha256File(partial));
      writeCopied(list, copies);
      copied += 1;
    }
    const own = [...copies.keys()].filter((stamp) => {
      const file = path.join(target, fileNameFor(stamp));
      return existsSync(file) && sha256File(file) === copies.get(stamp);
    });
    const expired = expiredBackups(own, now);
    for (const stamp of expired) {
      rmSync(path.join(target, fileNameFor(stamp)));
      copies.delete(stamp);
    }
    if (expired.length > 0) writeCopied(list, copies);
    // A backup dated in the future (a wrong clock) is not a recent one.
    return { copied, removed: expired.length, newest: stamps.filter((stamp) => stampDate(stamp) - now < 24 * 60 * 60 * 1000).at(-1) ?? null };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await runMain(async () => {
    const remote = process.env.FAYLO_BACKUP_REMOTE;
    if (!remote) throw new BackupError("Set FAYLO_BACKUP_REMOTE to the address of the storage repository.");
    const folder = process.env.FAYLO_BACKUP_FOLDER?.trim();
    if (!folder) {
      throw new BackupError("The command does not know where to put the copies. Write FAYLO_BACKUP_FOLDER=~/faylo-online-backups in front of the command. Nothing was copied or removed.");
    }
    const { copied, removed, newest } = pullBackups({ remote, folder });
    process.stdout.write(`Copied ${copied}, removed ${removed} expired. Newest backup: ${newest ?? "none"}.\n`);
    if (!newest || Date.now() - stampDate(newest).getTime() > STALE_AFTER) {
      throw new BackupError("There is no backup from the last two days. On GitHub, open Actions, Nightly backup: look for a failed or disabled workflow.");
    }
  });
}
