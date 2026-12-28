// The database stage of a release (#248).
// node scripts/release/database.mjs check   lists the pending migrations and tries them in a transaction that is rolled back
// node scripts/release/database.mjs apply   runs the same script and commits it, then checks the result
// Settings: RELEASE_DB_HOST, RELEASE_DB_USER, RELEASE_DB_PASSWORD, RELEASE_DB_CA_CERT; optional RELEASE_DB_PORT, RELEASE_DB_NAME,
// RELEASE_PREVIOUS_MIGRATION, RELEASE_DATABASE_RESTORED ("true" only after a restore), BACKUP_DOCKER_NETWORK.
// --root <folder> is for the tests.
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { BackupError, connectionFromEnv, parseEntries, runClient } from "../backup/lib.mjs";
import {
  checkMigrationText, compareTables, explainReleaseError, listMigrations, mergeDeclarations, planMigrations, readDeclaration, refuseRerun, releaseSql,
  runStage, say, setOutput,
} from "./lib.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const PSQL = ["psql", "-X", "-q", "-A", "-t", "-w", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=sqlstate"];
const STATE = `SELECT json_build_object('user', current_user,
  'versions', (SELECT json_agg(version ORDER BY version) FROM supabase_migrations.schema_migrations))`;

function withFolder(action) {
  const folder = mkdtempSync(path.join(tmpdir(), "faylo-release-"));
  try {
    return action(folder);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

function readApplied(connection) {
  const explain = (stderr) => (/ERROR:\s+(42P01|3F000)/.test(stderr)
    ? "The database has no migration history. Load the data into it first (setup guide)." : explainReleaseError([])(stderr));
  const state = JSON.parse(withFolder((folder) => runClient(folder, [...PSQL, "-c", STATE], connection, explain)));
  if (state.user !== "postgres") throw new BackupError("The release needs the postgres user.");
  return state.versions ?? [];
}

function runRelease({ connection, root, pending, declaration, end }) {
  return withFolder((folder) => {
    copyFileSync(path.join(here, "../backup/fingerprint.sql"), path.join(folder, "fingerprint.sql"));
    copyFileSync(path.join(here, "security.sql"), path.join(folder, "security.sql"));
    pending.forEach((migration, index) => copyFileSync(path.join(root, "supabase/migrations", migration.file), path.join(folder, `m${index}.sql`)));
    writeFileSync(path.join(folder, "release.sql"), releaseSql({ pending, checks: declaration.checks, end }));
    runClient(folder, [...PSQL, "-f", "/work/release.sql"], connection, explainReleaseError(pending));
    const lines = (name) => readFileSync(path.join(folder, name), "utf8").split("\n").filter(Boolean);
    return {
      before: pending.length > 0 ? parseEntries(lines("before.jsonl").join("\n")) : [],
      after: pending.length > 0 ? parseEntries(lines("after.jsonl").join("\n")) : [],
      checks: lines("checks.jsonl").map((line) => JSON.parse(line)),
      versions: lines("versions.txt"),
    };
  });
}

function verify(result, { declaration, pending, versions }) {
  if (result.versions.join() !== versions.join()) throw new BackupError("The list of applied migrations is not as expected.");
  const failed = result.checks.filter((check) => check.ok !== true).map((check) => check.name);
  if (failed.length > 0) throw new BackupError(`These checks failed: ${failed.join("; ")}.`);
  say(`Checks passed: ${result.checks.length}.`);
  if (pending.length === 0) return;
  const { unexpected, same, changed, added } = compareTables(result.before, result.after, declaration.tables);
  if (unexpected.length > 0) throw new BackupError(`Tables changed without a declaration: ${unexpected.join(", ")}.`);
  say(`Tables unchanged: ${same}. Changed as declared: ${changed}. New: ${added}.`);
}

const { values, positionals } = parseArgs({ allowPositionals: true, options: { root: { type: "string" } } });
const apply = positionals[0] === "apply";

await runStage(apply ? "Database" : "Database pre-checks", async () => {
  if (!apply && positionals[0] !== "check") throw new BackupError("Usage: node scripts/release/database.mjs check|apply");
  refuseRerun();
  const root = path.resolve(values.root ?? path.join(here, "../.."));
  let changed = "no";
  try {
    const connection = connectionFromEnv("RELEASE_DB", process.env);
    const applied = readApplied(connection);
    const { pending, last, ahead } = planMigrations({ files: listMigrations(root), applied, previous: process.env.RELEASE_DATABASE_RESTORED === "true" ? "" : process.env.RELEASE_PREVIOUS_MIGRATION?.trim() ?? "" });
    for (const migration of pending) checkMigrationText(migration.file, readFileSync(path.join(root, "supabase/migrations", migration.file), "utf8"));
    const declaration = mergeDeclarations(pending.map((migration) => readDeclaration(root, migration)));
    const versions = [...applied, ...pending.map((migration) => migration.version)];
    say(`Last applied migration: ${last}. Pending: ${pending.length}.`);
    for (const migration of pending) say(migration.file);
    for (const [name, change] of Object.entries(declaration.tables)) say(`May change: ${name} (${change === "rows" ? "rows can go, or the whole table" : "values"}).`);
    if (ahead) say("The database is newer than the last marked release: an earlier release did not finish or was not marked.");

    if (!apply || pending.length === 0) {
      // Nothing is kept: this transaction is rolled back.
      verify(runRelease({ connection, root, pending, declaration, end: "ROLLBACK" }), { declaration, pending, versions: applied });
      if (!apply && pending.length > 0) say("Trial run passed and rolled back. The database is unchanged.");
      return;
    }
    changed = "unknown";
    let result;
    try {
      result = runRelease({ connection, root, pending, declaration, end: "COMMIT" });
    } catch (error) {
      // The answer to COMMIT can get lost on the way. Ask again; a second failure leaves it unknown.
      const now = readApplied(connection);
      changed = now.join() === applied.join() ? "no" : "yes";
      throw error;
    }
    changed = "yes";
    verify(result, { declaration, pending, versions });
    say(`Migrations applied: ${pending.length}.`);
  } finally {
    if (apply) setOutput("changed", changed);
  }
});
