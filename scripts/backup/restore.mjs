// Restores an encrypted backup into an EMPTY Supabase database and compares every table with the backup's fingerprints (#247).
// node scripts/backup/restore.mjs --backup <file.tar.age> --identity <private key file> --target <project reference> [--allow-newer-postgres]
// Settings: RESTORE_DB_HOST, RESTORE_DB_USER, RESTORE_DB_PASSWORD, RESTORE_DB_CA_CERT; optional RESTORE_DB_PORT, RESTORE_DB_NAME,
// AGE_BIN, BACKUP_DOCKER_NETWORK. The user must be `postgres`: it becomes the owner of every restored object.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import {
  ARCHIVE_FILES, BackupError, compareEntries, connectionFromEnv, filterRestoreList, hasAgeHeader, parseEntries, runClient, runMain,
  runTool, seriousDifferences, sha256File,
} from "./lib.mjs";

const PSQL = ["psql", "-X", "-q", "-A", "-t", "-w", "-v", "ON_ERROR_STOP=1"];

const TARGET_FACTS = `SELECT json_build_object(
  'major', current_setting('server_version_num')::integer / 10000,
  'user', current_user,
  'objects', (SELECT count(*) FROM pg_class AS c JOIN pg_namespace AS n ON n.oid = c.relnamespace
              WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm', 'S')),
  'schemas', (SELECT count(*) FROM pg_namespace WHERE nspname IN ('private', 'supabase_migrations')),
  'functions', (SELECT count(*) FROM pg_proc WHERE pronamespace = 'public'::regnamespace),
  'auth', to_regclass('auth.users') IS NOT NULL AND to_regclass('auth.identities') IS NOT NULL)`;

// A new project grants every new table and function to its API roles. Without this, restored tables would be more open
// than the originals. The backup's own default grants are put back at the end of the restore.
const CLOSE_DEFAULTS = ["TABLES", "SEQUENCES", "FUNCTIONS"]
  .map((kind) => `ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON ${kind} FROM postgres, anon, authenticated, service_role;`)
  .join("\n");

function readManifest(workDir) {
  let manifest;
  try {
    manifest = JSON.parse(readFileSync(path.join(workDir, "manifest.json"), "utf8"));
  } catch {
    throw new BackupError("The backup's manifest could not be read.");
  }
  if (manifest.format !== 1) throw new BackupError("This backup has an unknown format.");
  for (const name of ["app.dump", "auth.dump", "fingerprint.sql"]) {
    if (manifest.files?.[name] !== sha256File(path.join(workDir, name))) throw new BackupError("The backup is damaged: a file does not match its fingerprint.");
  }
  return { ...manifest, entries: parseEntries(manifest.entries.map((entry) => JSON.stringify(entry)).join("\n")) };
}

function checkTarget(workDir, connection, manifest, allowNewer) {
  const facts = JSON.parse(runClient(workDir, [...PSQL, "-c", TARGET_FACTS], connection));
  if (facts.user !== "postgres") throw new BackupError("Restore as the postgres user.");
  if (!facts.auth) throw new BackupError("The target has no Supabase Auth tables. Use a new Supabase project or the isolated stack.");
  const users = Number(runClient(workDir, [...PSQL, "-c", "SELECT count(*) FROM auth.users"], connection));
  if (facts.objects > 0 || facts.schemas > 0 || users !== 0) throw new BackupError("The target database is not empty. Nothing was changed.");
  if (facts.functions > 0) throw new BackupError("The target already has functions in its public schema. Create the project without automatic RLS. Nothing was changed.");
  if (facts.major < manifest.serverMajor) throw new BackupError("The target runs an older Postgres version than the backup. Nothing was changed.");
  if (facts.major > manifest.serverMajor && !allowNewer) {
    throw new BackupError("The target runs a newer Postgres version. Nothing was changed. Add --allow-newer-postgres to restore anyway.");
  }
  return facts.major > manifest.serverMajor;
}

await runMain(async () => {
  let options;
  try {
    options = parseArgs({ options: {
      backup: { type: "string" }, identity: { type: "string" }, target: { type: "string" },
      "allow-newer-postgres": { type: "boolean", default: false },
    } }).values;
  } catch {
    options = {};
  }
  if (!options.backup || !options.identity || !options.target) {
    throw new BackupError("Usage: node scripts/backup/restore.mjs --backup <file.tar.age> --identity <private key file> --target <project reference>");
  }
  const connection = connectionFromEnv("RESTORE_DB", process.env);
  // `postgres.<project reference>` through the pooler; without a reference, the host itself.
  const { PGUSER, PGHOST } = connection.variables;
  if (options.target !== (PGUSER.split(".")[1] ?? PGHOST)) throw new BackupError("--target is not the project in RESTORE_DB_USER. Nothing was changed.");
  const workDir = mkdtempSync(path.join(tmpdir(), "faylo-restore-"));
  try {
    let encrypted = false;
    try {
      encrypted = hasAgeHeader(options.backup);
    } catch { /* reported below */ }
    if (!encrypted) throw new BackupError("The backup file is missing or is not an age file.");
    const archive = path.join(workDir, "backup.tar");
    runTool(process.env.AGE_BIN || "age", ["--decrypt", "--identity", options.identity, "--output", archive, options.backup],
      "The backup could not be decrypted. This is not the matching private key, or the file is damaged.");
    runTool("tar", ["--extract", "--file", archive, "--directory", workDir, "--no-same-owner", ...ARCHIVE_FILES], "The backup could not be unpacked.");
    const manifest = readManifest(workDir);
    const newer = checkTarget(workDir, connection, manifest, options["allow-newer-postgres"]);

    writeFileSync(path.join(workDir, "app.list"), filterRestoreList(runClient(workDir, ["pg_restore", "--list", "/work/app.dump"])));
    runClient(workDir, ["pg_restore", "--no-owner", "--use-list=/work/app.list", "--file=/work/app.sql", "/work/app.dump"]);
    runClient(workDir, ["pg_restore", "--no-owner", "--data-only", "--file=/work/auth.sql", "/work/auth.dump"]);
    writeFileSync(path.join(workDir, "before.sql"), `${CLOSE_DEFAULTS}\n`);
    // One transaction: a failure leaves the target empty. Sign-in rows go first because Faylo's tables refer to them.
    runClient(workDir, [...PSQL, "--single-transaction", "-f", "/work/before.sql", "-f", "/work/auth.sql", "-f", "/work/app.sql"], connection);

    runClient(workDir, [...PSQL, "-f", "/work/fingerprint.sql"], connection);
    const differences = compareEntries(manifest.entries, parseEntries(readFileSync(path.join(workDir, "entries.jsonl"), "utf8")));
    const serious = seriousDifferences(differences, newer);
    if (serious.length > 0) throw new BackupError(`The restored database differs from the backup: ${serious.join(", ")}. Do not use it.`);
    const tables = manifest.entries.filter((entry) => entry.kind === "table");
    const summary = `Restored the backup of ${manifest.createdAt}: ${tables.length} tables, ${tables.reduce((sum, entry) => sum + entry.count, 0)} rows.`;
    process.stdout.write(differences.length === 0
      ? `${summary} All row counts and fingerprints are equal.\n`
      : `${summary} Rows and rights are equal. The newer Postgres version describes these differently, check them by hand: ${differences.join(", ")}.\n`);
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});
