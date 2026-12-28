// Shared rules of the release scripts (#248). Only `node:` modules and the backup rules: the job that holds the database
// password installs no npm package. Its log is public: fixed texts, counts, and names that are in the public code.
import { appendFileSync, existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { BackupError, classifyDatabaseError, runMain } from "../backup/lib.mjs";

const HISTORY_TABLE = "supabase_migrations.schema_migrations";
const TRANSACTION_WORD = /^\s*(?:BEGIN|COMMIT|END|ROLLBACK|ABORT|SAVEPOINT|RELEASE|START\s+TRANSACTION|PREPARE\s+TRANSACTION)\b/i;
// Every step starts from the role's own settings. A statement waits at most 10 seconds for a lock. A transaction that sits idle
// for a minute (a cut connection) is ended, so that it cannot keep the locks.
const SETTINGS = "RESET ROLE;\nRESET ALL;\nSET LOCAL lock_timeout = '10s';\nSET LOCAL statement_timeout = '5min';\nSET LOCAL idle_in_transaction_session_timeout = '1min';";
// Reading goes on; writing waits until the end, so the fingerprints before and after differ only by the migrations.
const LOCK_TABLES = `SELECT format('LOCK TABLE %I.%I IN EXCLUSIVE MODE', n.nspname, c.relname)
FROM pg_class AS c JOIN pg_namespace AS n ON n.oid = c.relnamespace
WHERE n.nspname IN ('public', 'private') AND c.relkind IN ('r', 'p') ORDER BY 1
\\gexec`;

export function listMigrations(root) {
  const folder = path.join(root, "supabase/migrations");
  return readdirSync(folder).filter((file) => file.endsWith(".sql")).sort().map((file) => {
    const match = /^(\d{14})_([a-z0-9_]+)\.sql$/.exec(file);
    if (!match) throw new BackupError(`The migration file name ${file} is not valid.`);
    return { file, version: match[1], name: match[2] };
  });
}

// `previous` is the last migration of the previous release, or empty for the first one.
export function planMigrations({ files, applied, previous }) {
  if (applied.length === 0) throw new BackupError("The database has no migration history. Load the data into it first (setup guide).");
  const known = new Set(files.map((file) => file.version));
  if (applied.some((version) => !known.has(version))) throw new BackupError("The database has a migration that this version of the code does not have.");
  const done = new Set(applied);
  const last = [...applied].sort().at(-1);
  const pending = files.filter((file) => !done.has(file.version));
  const skipped = pending.filter((file) => file.version < last);
  if (skipped.length > 0) throw new BackupError(`An older migration was never applied: ${skipped.map((file) => file.file).join(", ")}. Give it a newer number.`);
  if (previous && last < previous) throw new BackupError("The database is behind the last release. If you restored an older backup, start again and tick \"Only after restoring a backup\". Otherwise ask for help first.");
  return { pending, last, ahead: Boolean(previous) && last > previous };
}

// Leaves only the SQL outside comments, function bodies, texts and quoted names. PostgreSQL allows a comment inside a comment;
// this pattern does not follow that, so it leaves a mark and the file is refused.
const bare = (text) => text.replace(/--[^\n\r]*|\/\*[\s\S]*?\*\/|(?<![\w$\u0080-\uffff])\$([A-Za-z_\u0080-\uffff][\w\u0080-\uffff]*)?\$[\s\S]*?\$\1\$|\b[eE]'(?:\\[\s\S]|''|[^'\\])*'|'(?:''|[^'])*'|"(?:""|[^"])*"/g,
  (part) => (part.startsWith("/*") && part.includes("/*", 2) ? " /* " : " "));

export function checkMigrationText(file, text) {
  const sql = bare(text);
  if (/\/\*|\*\//.test(sql)) throw new BackupError(`${file} has a comment inside a comment, or one that does not end. Write it another way.`);
  if (sql.split(";").some((statement) => TRANSACTION_WORD.test(statement))) throw new BackupError(`${file} starts or ends a transaction itself. Remove that line: the release runs everything in one transaction.`);
  if (sql.includes("\\")) throw new BackupError(`${file} uses a backslash command. Migrations hold SQL only.`);
}

// supabase/release/<version>.json, optional: what a migration may change, and its own checks.
// tables: "content" = values may change, the row count may not; "rows" = the count may change too, or the table goes.
// checks: one SELECT that returns true. They run in a read-only transaction.
export function readDeclaration(root, migration) {
  const file = path.join(root, "supabase/release", `${migration.version}.json`);
  if (!existsSync(file)) return { tables: {}, checks: [] };
  const wrong = (why) => new BackupError(`supabase/release/${migration.version}.json is not valid: ${why}.`);
  let value;
  try {
    value = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    throw wrong("it is not JSON");
  }
  const plain = (item) => typeof item === "object" && item !== null && !Array.isArray(item);
  if (!plain(value) || Object.keys(value).some((key) => !["tables", "checks"].includes(key))) throw wrong("only tables and checks are allowed");
  const { tables = {}, checks = [] } = value;
  if (!plain(tables) || Object.entries(tables).some(([name, change]) => !/^(public|private)\.[a-z0-9_]+$/.test(name) || !["content", "rows"].includes(change))) {
    throw wrong("a table needs its schema and the word content or rows");
  }
  if (!Array.isArray(checks)) throw wrong("checks is not a list");
  for (const check of checks) {
    if (!plain(check) || !/^[A-Za-z0-9 ,.'()-]{5,120}$/.test(check.name ?? "")) throw wrong("a check needs a short plain name");
    if (typeof check.sql !== "string" || !/^SELECT\s/i.test(check.sql) || check.sql.length > 2000) throw wrong("a check needs one SELECT");
    if (/[;\\]/.test(check.sql) || /(^|[^:]):(?=[\w'"{])/.test(check.sql)) throw wrong("a check may not hold ; or \\ or :name");
  }
  return { tables, checks };
}

export function mergeDeclarations(declarations) {
  const tables = {};
  for (const declaration of declarations) {
    for (const [name, change] of Object.entries(declaration.tables)) if (tables[name] !== "rows") tables[name] = change;
  }
  return { tables, checks: declarations.flatMap((declaration) => declaration.checks) };
}

// The hashes are compared here and never printed: a hash of a small table can be guessed.
export function compareTables(before, after, allowed) {
  const pick = (entries) => new Map(entries.filter((entry) => entry.kind === "table" && entry.name !== HISTORY_TABLE).map((entry) => [entry.name, entry]));
  const left = pick(before);
  const right = pick(after);
  const result = { unexpected: [], same: 0, changed: 0, added: [...right.keys()].filter((name) => !left.has(name)).length };
  for (const [name, old] of left) {
    const now = right.get(name);
    if (now && now.count === old.count && now.sha256 === old.sha256) result.same += 1;
    else if (allowed[name] === "rows" || (allowed[name] === "content" && now?.count === old.count)) result.changed += 1;
    else result.unexpected.push(name);
  }
  return result;
}

const quote = (text) => `'${text.replaceAll("'", "''")}'`;

// One transaction for the whole release. The trial run and the real run differ only in the last word.
// REPEATABLE READ: a sign-in during the release changes auth.users, which is not locked, and must not look like our change.
export function releaseSql({ pending, checks, end }) {
  if (!["COMMIT", "ROLLBACK"].includes(end)) throw new Error("end must be COMMIT or ROLLBACK");
  const fingerprint = (name) => ["\\i /work/fingerprint.sql", `\\! mv /work/entries.jsonl /work/${name}.jsonl`];
  return [
    "\\set ON_ERROR_STOP on", "\\set VERBOSITY sqlstate", "BEGIN ISOLATION LEVEL REPEATABLE READ;", SETTINGS,
    ...(pending.length > 0 ? [LOCK_TABLES, ...fingerprint("before")] : []),
    ...pending.flatMap((migration, index) => [
      SETTINGS, `\\i /work/m${index}.sql`, "SET CONSTRAINTS ALL IMMEDIATE;",
      `INSERT INTO supabase_migrations.schema_migrations (version, name) VALUES (${quote(migration.version)}, ${quote(migration.name)});`,
    ]),
    ...(pending.length > 0 ? fingerprint("after") : []),
    SETTINGS, "SET TRANSACTION READ ONLY;",
    "\\o /work/checks.jsonl",
    ...checks.map((check) => `SELECT json_build_object('name', ${quote(check.name)}, 'ok', (\n${check.sql}\n) IS TRUE);`),
    "\\i /work/security.sql", "\\o", `${end};`,
    "\\o /work/versions.txt", "SELECT version FROM supabase_migrations.schema_migrations ORDER BY version;", "\\o", "",
  ].join("\n");
}

export function explainReleaseError(pending) {
  return (stderr) => {
    const code = /ERROR:\s+([0-9A-Z]{5})\b/.exec(stderr)?.[1];
    const file = pending[/psql:\/work\/m(\d+)\.sql:\d+: ERROR:/.exec(stderr)?.[1]]?.file;
    if (["55P03", "40P01", "40001"].includes(code)) return "The database was busy. Close Faylo and start the release again.";
    if (file) {
      const hint = { "55P04": " It uses an enum value that another migration of this release adds: release that one first.", 25001: " It cannot run inside a transaction: write it another way." }[code] ?? "";
      return `The migration ${file} was refused (code ${code}).${hint}`;
    }
    if (code === "25006") return "A release check tried to write. Checks may only read.";
    if (code === "42501") return "The database user may not do this step. The release needs the postgres user.";
    if (code) return `The database refused a release step (code ${code}).`;
    return classifyDatabaseError(stderr);
  };
}

function addToSummary(text) {
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);
}

export function say(line) {
  process.stdout.write(`${line}\n`);
  addToSummary(`- ${line}`);
}

export function setOutput(name, value) {
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${value}\n`);
}

// GitHub can run an old release again, with its old commit. That could put an old app online.
export function refuseRerun() {
  if (Number(process.env.GITHUB_RUN_ATTEMPT || 1) > 1) throw new BackupError("This is an old run started again. Nothing was done here. Start a new release: Actions, Release, Run workflow.");
}

// Runs one stage and writes its outcome to the run's summary page. A failure ends the process with code 1.
export async function runStage(title, action) {
  await runMain(async () => {
    addToSummary(`### ${title}\n`);
    try {
      await action();
      addToSummary("\nPassed.\n");
    } catch (error) {
      addToSummary(`\n**Failed.** ${error instanceof BackupError ? error.message : "Unexpected failure. No details are printed because this page is public."}\n`);
      throw error;
    }
  });
}

export const pause = () => new Promise((resolve) => setTimeout(resolve, Number(process.env.RELEASE_RETRY_MS ?? 5000)));
