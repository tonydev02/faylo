// Pushes the encrypted backup to the private storage repository and removes expired ones (#247).
// One branch with one root commit per backup: removing a branch removes that backup, and no history is ever rewritten.
// Settings: BACKUP_OUTPUT_DIR, BACKUP_STORAGE_REPOSITORY (owner/name), BACKUP_STORAGE_DEPLOY_KEY; optional BACKUP_ACCEPT_SMALLER=true.
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { BackupError, BRANCH_PREFIX, classifyGitError, expiredBackups, fileNameFor, hasAgeHeader, runMain, stampDate } from "./lib.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const MAX_BYTES = 90 * 1024 * 1024; // GitHub refuses files over 100 MB.

export async function assertPrivate(repository, fetchImpl = fetch) {
  if (!/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/.test(repository)) throw new BackupError("BACKUP_STORAGE_REPOSITORY must look like owner/name.");
  let status = 0;
  // Asked without a key: GitHub answers 404 to a stranger when the repository is private.
  for (let attempt = 1; attempt <= 3 && status !== 200 && status !== 404; attempt += 1) {
    try {
      status = (await fetchImpl(`https://github.com/${repository}`, { method: "HEAD", redirect: "manual" })).status;
    } catch {
      status = 0;
    }
  }
  if (status === 200) throw new BackupError("The storage repository is public. Nothing was stored. Make it private.");
  if (status !== 404) throw new BackupError("It could not be confirmed that the storage repository is private. Nothing was stored.");
}

export function storeBackup({ file, remote, now = new Date(), acceptSmaller = false, sshCommand }) {
  const stamp = /^faylo-(.+)\.tar\.age$/.exec(path.basename(file))?.[1] ?? "";
  if (!stampDate(stamp)) throw new BackupError("The backup file has an unexpected name.");
  if (!hasAgeHeader(file)) throw new BackupError("The file is not encrypted. Nothing was stored.");
  const size = statSync(file).size;
  if (size > MAX_BYTES) throw new BackupError("The backup is too large for the storage repository.");

  const clone = mkdtempSync(path.join(tmpdir(), "faylo-store-"));
  const git = (...args) => {
    const result = spawnSync("git", args, {
      cwd: clone, encoding: "utf8", timeout: 5 * 60 * 1000,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0", LC_ALL: "C", ...(sshCommand ? { GIT_SSH_COMMAND: sshCommand } : {}) },
    });
    if (result.error || result.status !== 0) throw new BackupError(classifyGitError(result.stderr ?? ""));
    return result.stdout.trim();
  };
  const heads = () => new Map(git("ls-remote", "--heads", "origin").split("\n").filter(Boolean).map((line) => {
    const [commit, ref] = line.split("\t");
    return [ref.replace("refs/heads/", ""), commit];
  }));
  const stampsOf = (map) => [...map.keys()].filter((name) => name.startsWith(BRANCH_PREFIX)).map((name) => name.slice(BRANCH_PREFIX.length)).filter(stampDate).sort();
  try {
    git("init", "--quiet", "--initial-branch=backup-work");
    git("remote", "add", "origin", remote);
    const before = heads();
    // GitHub keeps the default branch, so the first backup must not become it.
    if (!before.has("main")) throw new BackupError("The storage repository has no main branch. Create it with a README first.");

    const last = stampsOf(before).at(-1);
    if (last && !acceptSmaller) {
      git("fetch", "--quiet", "--depth=1", "origin", `refs/heads/${BRANCH_PREFIX}${last}`);
      if (size < Number(git("cat-file", "-s", `FETCH_HEAD:${fileNameFor(last)}`)) / 2) {
        throw new BackupError("The backup is less than half the size of the last one. Nothing was stored. If this is expected, run the workflow by hand with \"accept a smaller backup\".");
      }
    }

    copyFileSync(file, path.join(clone, path.basename(file)));
    git("add", "--", path.basename(file));
    git("-c", "user.name=Faylo backup", "-c", "user.email=backup@local.test", "-c", "commit.gpgsign=false", "commit", "--quiet", "-m", `Backup ${stamp}`);
    git("push", "--quiet", "origin", `HEAD:refs/heads/${BRANCH_PREFIX}${stamp}`);
    const after = heads();
    if (after.get(`${BRANCH_PREFIX}${stamp}`) !== git("rev-parse", "HEAD")) throw new BackupError("The stored backup could not be confirmed.");

    const expired = expiredBackups(stampsOf(after), now);
    if (expired.length > 0) {
      try {
        git("push", "--quiet", "origin", "--delete", ...expired.map((name) => `refs/heads/${BRANCH_PREFIX}${name}`));
      } catch {
        throw new BackupError("Tonight's backup is stored, but the expired ones could not be removed.");
      }
    }
    return { kept: stampsOf(after).length - expired.length, removed: expired.length };
  } finally {
    rmSync(clone, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await runMain(async () => {
    const env = process.env;
    const missing = ["BACKUP_OUTPUT_DIR", "BACKUP_STORAGE_REPOSITORY", "BACKUP_STORAGE_DEPLOY_KEY"].filter((name) => !env[name]?.trim());
    if (missing.length > 0) throw new BackupError(`Missing settings: ${missing.join(", ")}.`);
    const files = readdirSync(env.BACKUP_OUTPUT_DIR);
    if (files.length !== 1) throw new BackupError("There is no backup file to store.");
    const repository = env.BACKUP_STORAGE_REPOSITORY.trim();
    await assertPrivate(repository);
    const keyDir = mkdtempSync(path.join(tmpdir(), "faylo-key-"));
    try {
      const key = path.join(keyDir, "deploy-key");
      writeFileSync(key, `${env.BACKUP_STORAGE_DEPLOY_KEY.trim()}\n`, { mode: 0o600 });
      const sshCommand = `ssh -i "${key}" -o IdentitiesOnly=yes -o BatchMode=yes -o ConnectTimeout=30 -o StrictHostKeyChecking=yes -o UserKnownHostsFile="${path.join(here, "github-known-hosts")}"`;
      const { kept, removed } = storeBackup({
        file: path.join(env.BACKUP_OUTPUT_DIR, files[0]), remote: `git@github.com:${repository}.git`,
        acceptSmaller: env.BACKUP_ACCEPT_SMALLER === "true", sshCommand,
      });
      process.stdout.write(`Backup stored. Kept: ${kept}. Expired and removed: ${removed}.\n`);
    } finally {
      rmSync(keyDir, { recursive: true, force: true });
    }
  });
}
