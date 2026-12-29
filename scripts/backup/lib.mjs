// Shared rules of the backup and restore scripts (#247). Only `node:` modules: the job that holds the production
// secrets installs no npm package. Its log is public, so every message here is fixed text without details.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DEFAULT_CONTAINER, isThrowawayMachine } from "./machine.mjs";

// Postgres 17 client tools, pinned by digest. The major version must not be lower than the server's.
export const POSTGRES_IMAGE = "postgres:17.12-alpine3.25@sha256:84962f84a57fd2e6333de040999ad81cb6497e10bbf428579955fec06c5db325";
export const CLIENT_MAJOR = 17;
export const BRANCH_PREFIX = "backup/";
export const KEEP_DAYS = 30;
export const KEEP_AT_LEAST = 7;
export const MIN_DUMP_BYTES = 200_000; // The app dump of the synthetic seed measured 414,757 bytes (2026-12-28).
export const ARCHIVE_FILES = ["app.dump", "auth.dump", "fingerprint.sql", "manifest.json"];
export const REQUIRED_TABLES = [
  "auth.users", "auth.identities", "private.owner_allowlist", "public.accounts", "public.categories",
  "public.transactions", "public.account_entries", "supabase_migrations.schema_migrations",
];
// These may be empty until the owner's first entries (#270). store.mjs refuses one that held rows in the last backup.
export const ENTRY_TABLES = ["public.accounts", "public.categories", "public.transactions", "public.account_entries"];
export const EMPTY_TABLES_FILE = "empty-tables.txt";
const DAY = 24 * 60 * 60 * 1000;

// Its message is safe to print in a public log.
export class BackupError extends Error {}

export function backupStamp(date) {
  return `${date.toISOString().slice(0, 19).replace(/[-:]/g, "")}Z`;
}

export function stampDate(stamp) {
  const match = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(stamp);
  if (!match) return null;
  const [, year, month, day, hour, minute, second] = match;
  const date = new Date(`${year}-${month}-${day}T${hour}:${minute}:${second}Z`);
  return Number.isNaN(date.getTime()) || backupStamp(date) !== stamp ? null : date;
}

export function fileNameFor(stamp) {
  return `faylo-${stamp}.tar.age`;
}

// Older than 30 days, but never one of the newest seven: after a long pause the last good backups stay.
export function expiredBackups(stamps, now, { days = KEEP_DAYS, keep = KEEP_AT_LEAST } = {}) {
  return stamps
    .filter((stamp) => stampDate(stamp))
    .sort()
    .reverse()
    .slice(keep)
    .filter((stamp) => now.getTime() - stampDate(stamp).getTime() > days * DAY)
    .reverse();
}

export function classifyDatabaseError(stderr, purpose = "BACKUP_DB") {
  if (/password authentication failed|SASL/i.test(stderr)) return "The database password was refused. Check the user name and password secrets.";
  if (/certificate|SSL error|root\.crt/i.test(stderr)) return "The database server's certificate could not be checked. Check the certificate variable.";
  if (/server version mismatch/i.test(stderr)) return "The database runs a newer Postgres version than the backup tools. Update the pinned image.";
  if (/no matching (?:schemas|tables) were found/i.test(stderr)) return "The database answered, but it holds no Faylo data yet. Nothing was stored.";
  if (/tenant|not found|could not translate host name|timeout expired|timed out|refused|unreachable|closed the connection/i.test(stderr)) {
    return "The database did not answer. The free project may be paused: open the Supabase dashboard and resume it.";
  }
  const codes = [...stderr.matchAll(/(?:ERROR|FATAL):\s+([0-9A-Z]{5})\b/g)].map((match) => match[1]).filter((code) => code !== "22012");
  if (purpose === "RESTORE_DB" && (codes.includes("42501") || /permission denied/i.test(stderr))) {
    return "The restore user is not allowed to create something. Nothing was changed. Run again with FAYLO_SHOW_DETAILS=1 to see what.";
  }
  if (codes.includes("42501") || /permission denied/i.test(stderr)) return "The backup role is not allowed to read everything it needs. Run scripts/backup/backup-role.sql again.";
  return `The database step failed for an unknown reason${codes[0] ? ` (code ${codes[0]})` : ""}.`;
}

export function classifyGitError(stderr) {
  // First: Git adds "correct access rights" to every connection failure, so that phrase proves nothing.
  if (/could not resolve|timed out|connection refused|connection reset|unreachable/i.test(stderr)) return "The storage repository could not be reached.";
  if (/permission denied|read.only|repository not found|authentication failed/i.test(stderr)) {
    return "The storage repository refused the key. The deploy key may have been removed or may lack write access.";
  }
  if (/large files|exceeds|quota|no space|too large|size limit/i.test(stderr)) return "The storage repository is full or the file is too large.";
  return "The storage repository could not be reached or did not accept the change.";
}

// The only server reached without TLS is a local Supabase container on this machine's own Docker network.
export function usesTls(host) {
  return !/^supabase_db_[a-z0-9-]+$/.test(host);
}

// The default local stack can hold the owner's real data: a backup may read it, and nothing else may connect to it.
// The machine is a fact of this process, so it is not taken from the settings of the connection.
export function localDatabaseProblem(prefix, host, env = process.env, checkout) {
  if (host !== DEFAULT_CONTAINER || prefix === "BACKUP_DB" || isThrowawayMachine(env, checkout)) return null;
  return "This is the app's own local database, which can hold real data. Only a backup may use it. Nothing was changed. "
    + "For a test, use the test stack (docs/database.md). For the hosted database, follow docs/release.md or docs/backup-and-restore.md.";
}

export function connectionFromEnv(prefix, env) {
  const value = (name) => env[`${prefix}_${name}`]?.trim() ?? "";
  const problem = localDatabaseProblem(prefix, value("HOST"));
  if (problem) throw new BackupError(problem);
  const tls = usesTls(value("HOST"));
  const missing = ["HOST", "USER", "PASSWORD", ...(tls ? ["CA_CERT"] : [])].filter((name) => !value(name));
  if (missing.length > 0) throw new BackupError(`Missing settings: ${missing.map((name) => `${prefix}_${name}`).join(", ")}.`);
  return {
    purpose: prefix,
    tls,
    caCert: value("CA_CERT"),
    network: env.BACKUP_DOCKER_NETWORK || "bridge",
    variables: {
      PGHOST: value("HOST"),
      PGPORT: value("PORT") || "5432",
      PGDATABASE: value("NAME") || "postgres",
      PGUSER: value("USER"),
      PGPASSWORD: env[`${prefix}_PASSWORD`],
      PGCONNECT_TIMEOUT: "30",
      PGAPPNAME: "faylo-backup",
      ...(tls ? { PGSSLMODE: "verify-full", PGSSLROOTCERT: "/work/ca.crt" } : { PGSSLMODE: "disable" }),
    },
  };
}

export function showDetails(text) {
  // For local work on synthetic data. Never in GitHub Actions: that log is public.
  if (process.env.FAYLO_SHOW_DETAILS === "1" && process.env.GITHUB_ACTIONS !== "true") process.stderr.write(`${text}\n`);
}

// Runs a Postgres client tool in the pinned container. `--env NAME` without a value keeps the password out of the
// process list. Without a connection the container has no network at all.
export function runClient(workDir, command, connection, explain = classifyDatabaseError) {
  const variables = connection?.variables ?? {};
  if (connection?.tls) writeFileSync(path.join(workDir, "ca.crt"), `${connection.caCert}\n`);
  const args = [
    "run", "--rm", "--quiet", "--network", connection ? connection.network : "none",
    "--user", `${process.getuid()}:${process.getgid()}`,
    "--volume", `${workDir}:/work`, "--workdir", "/work", "--env", "HOME=/tmp",
    ...Object.keys(variables).flatMap((name) => ["--env", name]),
    POSTGRES_IMAGE, ...command,
  ];
  const result = spawnSync("docker", args, {
    env: { ...process.env, ...variables }, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout: 10 * 60 * 1000,
  });
  if (result.error || [125, 126, 127].includes(result.status)) {
    showDetails(result.stderr ?? String(result.error));
    throw new BackupError("The Postgres tools container could not run.");
  }
  if (result.status !== 0) {
    showDetails(result.stderr);
    throw new BackupError(explain(result.stderr, connection?.purpose));
  }
  return result.stdout;
}

export function runTool(command, args, failure) {
  const result = spawnSync(command, args, { encoding: "utf8", stdio: ["inherit", "pipe", "pipe"] });
  if (result.error?.code === "ENOENT") throw new BackupError(`${path.basename(command)} is not installed.`);
  if (result.error || result.status !== 0) {
    showDetails(result.stderr ?? "");
    throw new BackupError(failure);
  }
  return result.stdout;
}

export function parseEntries(text) {
  const entries = text.split("\n").filter(Boolean).map((line) => {
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      entry = null;
    }
    if (!entry || typeof entry.kind !== "string" || typeof entry.name !== "string" || !Number.isInteger(entry.count)
      || !/^[0-9a-f]{64}$/.test(entry.sha256 ?? "")) throw new BackupError("The fingerprints could not be read.");
    return { kind: entry.kind, name: entry.name, count: entry.count, sha256: entry.sha256 };
  });
  if (entries.length === 0) throw new BackupError("The fingerprints could not be read.");
  return entries;
}

// Returns the entry tables that hold no row yet. A missing table is never one of them.
export function checkPlausible(entries, dumpBytes) {
  const counts = new Map(entries.filter((entry) => entry.kind === "table").map((entry) => [entry.name, entry.count]));
  if (REQUIRED_TABLES.some((name) => !(counts.get(name) > 0) && !(ENTRY_TABLES.includes(name) && counts.get(name) === 0))) {
    throw new BackupError("Main tables are missing or empty. Nothing was stored.");
  }
  if (dumpBytes < MIN_DUMP_BYTES) throw new BackupError("The dump is too small to be complete. Nothing was stored.");
  return ENTRY_TABLES.filter((name) => counts.get(name) === 0);
}

// Names every entry that is missing, extra or different. An empty list means equal.
export function compareEntries(expected, actual) {
  const key = (entry) => `${entry.kind} ${entry.name}`;
  const value = (entry) => (entry ? `${entry.count} ${entry.sha256}` : undefined);
  const left = new Map(expected.map((entry) => [key(entry), entry]));
  const right = new Map(actual.map((entry) => [key(entry), entry]));
  return [...new Set([...left.keys(), ...right.keys()])].filter((name) => value(left.get(name)) !== value(right.get(name))).sort();
}

// A newer Postgres version may describe these in other words. Rows and rights must be equal on every version.
const WORDING_KINDS = ["column (all)", "constraint (all)", "index (all)", "type (all)", "view (all)"];
export function seriousDifferences(differences, newer) {
  return newer ? differences.filter((name) => !WORDING_KINDS.includes(name)) : differences;
}

// The public key is committed, so a change is a pull request. It is not a secret.
export function readRecipient(file) {
  let text = "";
  try {
    text = readFileSync(file, "utf8");
  } catch { /* reported below */ }
  const lines = text.split("\n").map((line) => line.trim()).filter((line) => line && !line.startsWith("#"));
  if (lines.length === 0) throw new BackupError("scripts/backup/recipient.txt holds no public key yet.");
  if (lines.length !== 1 || !/^age1pq1[0-9a-z]{1000,}$/.test(lines[0])) {
    throw new BackupError("scripts/backup/recipient.txt must hold exactly one post-quantum age public key (age1pq1...).");
  }
  return lines[0];
}

// Drops the `public` schema itself (a new project has its own) and the default grants of a role that only Supabase
// may change. Supabase's own `db dump` leaves out the same role's default grants.
export function filterRestoreList(list) {
  return list.split("\n").filter((line) => {
    const item = /^\d+; \d+ \d+ (.+)$/.exec(line)?.[1];
    if (!item) return true;
    if (/^(SCHEMA - public|COMMENT - SCHEMA public|ACL - SCHEMA public) /.test(item)) return false;
    return !item.startsWith("DEFAULT ACL ") || item.endsWith(" postgres");
  }).join("\n");
}

export function sha256File(file) {
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

export function hasAgeHeader(file) {
  return readFileSync(file).subarray(0, 22).toString("latin1") === "age-encryption.org/v1\n";
}

export async function runMain(action) {
  // With a listener, Ctrl-C ends the running tool but not this script, so the `finally` blocks still remove plain files.
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => {});
  try {
    await action();
  } catch (error) {
    const message = error instanceof BackupError ? error.message : "Unexpected failure. No details are printed because this log can be public.";
    if (!(error instanceof BackupError)) showDetails(String(error?.stack));
    process.stderr.write(`${process.env.GITHUB_ACTIONS === "true" ? "::error::" : ""}${message}\n`);
    process.exitCode = 1;
  }
}
