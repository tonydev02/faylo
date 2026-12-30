// `npm run test:backup`: dump, encrypt, decrypt, restore, compare, on synthetic data (#247).
// It makes two scratch databases inside the disposable test stack and drops them again. The stack's own database is only
// read, for the definition of Supabase's auth schema. The scripts under test are the ones the nightly job runs.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { machineVariables, requireDisposableTarget, resolveWorkdir } from "../target-guard.mjs";
import { compareEntries, connectionFromEnv, parseEntries } from "../../scripts/backup/lib.mjs";
import { readDeclaration } from "../../scripts/release/lib.mjs";
import { loginAsBackupRole, makeKeyPair, setUpBackupRole } from "../../scripts/setup/lib.mjs";
import { makeSyntheticBackup } from "./rehearsal.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const SOURCE = "faylo_backup_source";
const TARGET = "faylo_backup_target";
const { dbContainer } = await requireDisposableTarget({ workdir: resolveWorkdir() });

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, ...options });
  if (result.error) throw result.error;
  return result;
}
function must(result, what) {
  if (result.status !== 0) throw new Error(`${what} failed:\n${result.stderr}`);
  return result.stdout;
}
// Local superuser password of every Supabase development stack, not a secret.
const inContainer = (args, input) => run("docker", ["exec", "-i", "-e", "PGPASSWORD=postgres", dbContainer, ...args], { input });
const sql = (database, input, user = "postgres") => must(
  inContainer(["psql", "-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1", "-h", "127.0.0.1", "-U", user, "-d", database], input), "SQL",
).trim();

function dropScratch() {
  sql("postgres", `DROP DATABASE IF EXISTS ${SOURCE} WITH (FORCE);\nDROP DATABASE IF EXISTS ${TARGET} WITH (FORCE);\nDROP ROLE IF EXISTS faylo_backup;`, "supabase_admin");
}

// What a new Supabase project looks like: the auth tables without rows, and default grants to the API roles.
function createEmptyProject(database) {
  sql("postgres", `CREATE DATABASE ${database} OWNER postgres TEMPLATE template0;`, "supabase_admin");
  const auth = must(inContainer(["pg_dump", "-h", "127.0.0.1", "-U", "supabase_admin", "-d", "postgres", "--schema-only", "--schema=auth"]), "Reading the auth schema");
  sql(database, auth, "supabase_admin");
  sql(database, `GRANT USAGE ON SCHEMA public TO postgres, anon, authenticated, service_role;
    ${["TABLES", "SEQUENCES", "FUNCTIONS"].map((kind) => `ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON ${kind} TO postgres, anon, authenticated, service_role;`).join("\n")}`, "supabase_admin");
}

const temp = mkdtempSync(path.join(tmpdir(), "faylo-roundtrip-"));
try {
  dropScratch();
  createEmptyProject(SOURCE);
  createEmptyProject(TARGET);

  const migrationsDir = path.join(root, "supabase/migrations");
  const migrations = readdirSync(migrationsDir).filter((name) => name.endsWith(".sql")).sort();
  for (const name of migrations) sql(SOURCE, readFileSync(path.join(migrationsDir, name), "utf8"));
  sql(SOURCE, `CREATE SCHEMA supabase_migrations;
    CREATE TABLE supabase_migrations.schema_migrations (version text PRIMARY KEY, statements text[], name text);
    INSERT INTO supabase_migrations.schema_migrations (version, name) VALUES
    ${migrations.map((name) => `('${name.split("_")[0]}', '${name.slice(name.indexOf("_") + 1, -4)}')`).join(",\n")};`);
  sql(SOURCE, readFileSync(path.join(root, "tests/backup/seed.sql"), "utf8"));

  const network = must(run("docker", ["inspect", "-f", "{{range $name, $value := .NetworkSettings.Networks}}{{$name}} {{end}}", dbContainer]), "Reading the network").trim().split(" ")[0];
  // The owner's setup helper makes the role (#249). Run again, it only gives a new password, and the old one stops working.
  const as249 = (user, secret) => connectionFromEnv("SETUP_DB", {
    SETUP_DB_HOST: dbContainer, SETUP_DB_NAME: SOURCE, SETUP_DB_USER: user, SETUP_DB_PASSWORD: secret, BACKUP_DOCKER_NETWORK: network,
  });
  const firstSetup = setUpBackupRole(as249("postgres", "postgres"));
  const secondSetup = setUpBackupRole(as249("postgres", "postgres"));
  assert.deepEqual([firstSetup.created, secondSetup.created], [true, false]);
  assert.throws(() => loginAsBackupRole(as249("faylo_backup", firstSetup.password)), /password was refused/);
  loginAsBackupRole(as249("faylo_backup", secondSetup.password));
  assert.throws(() => setUpBackupRole(as249("faylo_backup", secondSetup.password)), /postgres user/);
  const { password } = secondSetup;

  must(run("scripts/backup/install-age.sh", [path.join(temp, "bin")]), "Installing age");
  const key = (name) => {
    must(run(path.join(temp, "bin/age-keygen"), ["-o", path.join(temp, name)]), "Making a test key");
    return must(run(path.join(temp, "bin/age-keygen"), ["-y", path.join(temp, name)]), "Reading the test key").trim();
  };
  const recipient = key("owner.txt");
  const pair = makeKeyPair(path.join(temp, "bin/age-keygen"));
  assert.equal(must(run(path.join(temp, "bin/age-keygen"), ["-y"], { input: `${pair.privateKey}\n` }), "Reading the new key").trim(), pair.publicKey);
  key("stranger.txt");
  const recipientFile = (name, text) => { const file = path.join(temp, name); writeFileSync(file, `${text}\n`); return file; };

  const base = { PATH: process.env.PATH, HOME: process.env.HOME, AGE_BIN: path.join(temp, "bin/age"), BACKUP_DOCKER_NETWORK: network };
  if (process.env.DOCKER_HOST) base.DOCKER_HOST = process.env.DOCKER_HOST;
  if (process.env.FAYLO_SHOW_DETAILS) base.FAYLO_SHOW_DETAILS = process.env.FAYLO_SHOW_DETAILS;
  const create = (output, changes = {}) => run(process.execPath, ["scripts/backup/create.mjs"], { env: {
    ...base, BACKUP_DB_HOST: dbContainer, BACKUP_DB_NAME: SOURCE, BACKUP_DB_USER: "faylo_backup", BACKUP_DB_PASSWORD: password,
    BACKUP_RECIPIENT_FILE: recipientFile("recipient.txt", recipient), BACKUP_OUTPUT_DIR: path.join(temp, output), ...changes,
  } });
  const restore = (file, identity, target = dbContainer, extra = []) => run(process.execPath, ["scripts/backup/restore.mjs", "--backup", file, "--identity", path.join(temp, identity), "--target", target, ...extra], { env: {
    ...base, ...machineVariables(), RESTORE_DB_HOST: dbContainer, RESTORE_DB_NAME: TARGET, RESTORE_DB_USER: "postgres", RESTORE_DB_PASSWORD: "postgres",
  } });
  const refused = (result, message) => {
    assert.equal(result.status, 1);
    assert.match(result.stderr, message);
    if (!process.env.FAYLO_SHOW_DETAILS) assert.equal((result.stdout + result.stderr).includes(dbContainer), false, "the message names the host");
  };

  // The backup role reads and never writes, even when it turns its read-only setting off.
  const write = inContainer(["psql", "-X", "-q", "-v", "ON_ERROR_STOP=1", "-h", "127.0.0.1", "-U", "faylo_backup", "-d", SOURCE],
    "SET default_transaction_read_only = off; DELETE FROM public.accounts;");
  assert.notEqual(write.status, 0);
  assert.match(write.stderr, /permission denied/);

  // Refusals: wrong password, a database without Faylo's tables, a key of the old kind. None leaves a file.
  refused(create("wrong-password", { BACKUP_DB_PASSWORD: "wrong" }), /password was refused/);
  refused(create("empty-database", { BACKUP_DB_NAME: TARGET }), /holds no Faylo data yet/);
  refused(create("old-key", { BACKUP_RECIPIENT_FILE: recipientFile("old.txt", "age1lvyvwawkr0mcnnnncaghunadrqkmuf9e6507x9y920xxpp866cnql7dp2z") }), /post-quantum/);
  for (const name of ["wrong-password", "empty-database"]) assert.deepEqual(readdirSync(path.join(temp, name)), []);

  // The backup itself: one encrypted file, and a log without names, addresses or the password.
  const created = create("backup");
  must(created, "The backup");
  assert.match(created.stdout, /^Dump checked: \d+ tables, all main tables hold rows\. Encrypted: \d+ KB\.\n$/);
  assert.equal(created.stderr, "");
  const files = readdirSync(path.join(temp, "backup"));
  assert.equal(files.length, 1);
  assert.match(files[0], /^faylo-\d{8}T\d{6}Z\.tar\.age$/);
  const backup = path.join(temp, "backup", files[0]);
  const bytes = readFileSync(backup);
  for (const secret of ["backup-owner@local.test", "Backup dollars", "owner_allowlist", password]) assert.equal(bytes.includes(secret), false);

  // A restore names the project it writes to, so a stale setting in the terminal cannot send the data to another empty project.
  refused(restore(backup, "owner.txt", "another-project"), /--target/);
  assert.equal(sql(TARGET, "SELECT count(*) FROM auth.users;"), "0");

  // Another key and a damaged file are refused, and the target stays empty.
  refused(restore(backup, "stranger.txt"), /could not be decrypted/);
  const damaged = path.join(temp, "damaged.tar.age");
  const changed = Buffer.from(bytes);
  changed[changed.length - 100] ^= 1;
  writeFileSync(damaged, changed);
  refused(restore(damaged, "owner.txt"), /could not be decrypted/);
  assert.equal(sql(TARGET, "SELECT count(*) FROM auth.users;"), "0");

  // A new project with a function in `public` (for example Supabase's automatic RLS helper) is refused before anything changes.
  sql(TARGET, "CREATE FUNCTION public.control() RETURNS integer LANGUAGE sql AS 'SELECT 1';");
  refused(restore(backup, "owner.txt"), /already has functions/);
  sql(TARGET, "DROP FUNCTION public.control();");

  // The backup brings its own fingerprint SQL, so a later edit of that file cannot make an old backup look damaged.
  must(run(path.join(temp, "bin/age"), ["--decrypt", "--identity", path.join(temp, "owner.txt"), "--output", path.join(temp, "opened.tar"), backup]), "Opening the backup");
  assert.deepEqual(must(run("tar", ["--list", "--file", path.join(temp, "opened.tar")]), "Listing the backup").trim().split("\n"),
    ["app.dump", "auth.dump", "fingerprint.sql", "manifest.json"]);

  // The restore, then checks that do not use the script's own comparison.
  const restored = restore(backup, "owner.txt");
  must(restored, "The restore");
  assert.match(restored.stdout, /All row counts and fingerprints are equal\.\n$/);
  const facts = `SELECT json_build_object(
    'user', (SELECT id FROM auth.users), 'google', (SELECT provider_id FROM auth.identities),
    'owner', (SELECT owner_user_id FROM private.owner_allowlist),
    'migrations', (SELECT count(*) FROM supabase_migrations.schema_migrations),
    'entries', (SELECT json_agg(e ORDER BY e.id) FROM public.account_entries AS e),
    'transactions', (SELECT json_agg(t ORDER BY t.id) FROM public.transactions AS t),
    'anon', (SELECT count(*) FROM pg_class AS c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'
             AND has_table_privilege('anon', c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')),
    'openTables', (SELECT count(*) FROM pg_class AS c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' AND NOT c.relrowsecurity))`;
  const after = JSON.parse(sql(TARGET, facts));
  assert.deepEqual(after, JSON.parse(sql(SOURCE, facts)));
  assert.equal(after.user, "b2470000-0000-4000-8000-000000000001");
  assert.equal(after.google, "synthetic-google-subject");
  assert.equal(after.migrations, migrations.length);
  assert.equal(after.transactions.length, 4);

  // Controls: each change to the restored database must show up in exactly its own fingerprint. Every one is rolled back.
  const fingerprintSql = readFileSync(path.join(root, "scripts/backup/fingerprint.sql"), "utf8").split("\n").filter((line) => !line.startsWith("\\o")).join("\n");
  const fingerprints = (change = "") => parseEntries(sql(TARGET, `BEGIN;\n${change}\n${fingerprintSql}\nROLLBACK;`));
  const untouched = fingerprints();
  for (const [change, kind] of [
    ["ALTER POLICY accounts_owner_only ON public.accounts USING (true);", "policy (all)"],
    ["ALTER POLICY accounts_owner_only ON public.accounts WITH CHECK (true);", "policy (all)"],
    ["ALTER POLICY accounts_owner_only ON public.accounts TO anon;", "policy (all)"],
    ["ALTER TABLE public.accounts DISABLE ROW LEVEL SECURITY;", "relation (all)"],
    ["ALTER TABLE public.accounts NO FORCE ROW LEVEL SECURITY;", "relation (all)"],
    ["DO $do$ BEGIN EXECUTE replace(pg_get_functiondef('private.is_faylo_owner()'::regprocedure), 'SELECT 1', 'SELECT 2'); END $do$;", "function (all)"],
    ["ALTER FUNCTION private.is_faylo_owner() SECURITY INVOKER;", "function (all)"],
    ["ALTER FUNCTION private.is_faylo_owner() RESET search_path;", "function (all)"],
    ["DROP TRIGGER account_entries_reject_mutation ON public.account_entries;", "trigger (all)"],
    ["ALTER TABLE public.account_entries DISABLE TRIGGER account_entries_reject_mutation;", "trigger (all)"],
    ["ALTER TABLE public.accounts ADD CONSTRAINT control_check CHECK (true);", "constraint (all)"],
    ["GRANT SELECT ON public.accounts TO anon;", "grant (all)"],
    ["GRANT UPDATE (opening_balance) ON public.accounts TO authenticated;", "grant (all)"],
    ["GRANT EXECUTE ON FUNCTION private.is_faylo_owner() TO anon;", "grant (all)"],
    ["ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON TABLES FROM anon;", "default grant (all)"],
    ["UPDATE public.accounts SET name = 'Changed' WHERE name = 'Backup yen';", "table public.accounts"],
    ["GRANT CREATE ON SCHEMA public TO authenticated;", "schema access (all)"],
  ]) assert.deepEqual(compareEntries(untouched, fingerprints(change)), [kind], change);

  // Rights read straight from the catalogs, without the fingerprint script: the same answer on the source and the target.
  const rights = `SELECT json_agg(line ORDER BY line COLLATE "C") FROM (
    SELECT concat_ws('|', r, c.oid::regclass, p, has_table_privilege(r::name, c.oid, p)) AS line
    FROM pg_class AS c, unnest(ARRAY['anon', 'authenticated', 'service_role']) AS r,
      unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER', 'MAINTAIN']) AS p
    WHERE c.relnamespace IN ('public'::regnamespace, 'private'::regnamespace) AND c.relkind = 'r'
    UNION ALL
    SELECT concat_ws('|', r, c.oid::regclass, a.attname, p, has_column_privilege(r::name, c.oid, a.attnum, p))
    FROM pg_class AS c JOIN pg_attribute AS a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped,
      unnest(ARRAY['anon', 'authenticated']) AS r, unnest(ARRAY['SELECT', 'INSERT', 'UPDATE']) AS p
    WHERE c.relnamespace IN ('public'::regnamespace, 'private'::regnamespace) AND c.relkind = 'r'
    UNION ALL
    SELECT concat_ws('|', r, f.oid::regprocedure, has_function_privilege(r::name, f.oid, 'EXECUTE'))
    FROM pg_proc AS f, unnest(ARRAY['anon', 'authenticated', 'service_role']) AS r
    WHERE f.pronamespace IN ('public'::regnamespace, 'private'::regnamespace)) AS every_right`;
  assert.deepEqual(JSON.parse(sql(TARGET, rights)), JSON.parse(sql(SOURCE, rights)));

  // The restored Faylo works: the owner sees and adds entries, a stranger sees nothing.
  const as = (user, statement) => sql(TARGET, `BEGIN; SET LOCAL request.jwt.claim.sub = '${user}';
    SET LOCAL request.jwt.claims = '{"sub":"${user}","role":"authenticated"}'; SET LOCAL ROLE authenticated; ${statement} ROLLBACK;`);
  assert.equal(as(after.user, "SELECT count(*) FROM public.accounts;"), "4");
  assert.equal(as("b2470000-0000-4000-8000-000000000099", "SELECT count(*) FROM public.accounts;"), "0");
  assert.match(as(after.user, `SELECT public.post_transaction('b2472000-0000-4000-8000-000000000004', 'income', '2026-01-05', '1.00', 'USD',
    (SELECT id FROM public.categories WHERE name = 'Backup income'), (SELECT id FROM public.payment_methods WHERE name = 'Backup cash'),
    '[{"account_id":"b2471000-0000-4000-8000-000000000001","amount":"1.00","currency_code":"USD"}]'::jsonb, 'manual', 'After the restore');`), /^[0-9a-f-]{36}$/);

  // A second restore into the now filled database is refused.
  refused(restore(backup, "owner.txt"), /not empty/);

  // A newer Postgres, without one: the same backup, marked as made by the version before and sealed again.
  const olderBackup = (name, kind) => {
    const folder = path.join(temp, name);
    mkdirSync(folder);
    must(run("tar", ["--extract", "--file", path.join(temp, "opened.tar"), "--directory", folder]), "Unpacking the backup");
    const manifest = JSON.parse(readFileSync(path.join(folder, "manifest.json"), "utf8"));
    manifest.serverMajor -= 1;
    for (const entry of manifest.entries) if (entry.kind === kind) entry.sha256 = "0".repeat(64);
    writeFileSync(path.join(folder, "manifest.json"), JSON.stringify(manifest));
    must(run("tar", ["--create", "--file", path.join(folder, "backup.tar"), "--directory", folder, "app.dump", "auth.dump", "fingerprint.sql", "manifest.json"]), "Packing the backup");
    must(run(path.join(temp, "bin/age"), ["--encrypt", "--recipient", recipient, "--output", path.join(temp, `${name}.tar.age`), path.join(folder, "backup.tar")]), "Sealing the backup");
    return path.join(temp, `${name}.tar.age`);
  };
  const emptyTarget = () => {
    sql("postgres", `DROP DATABASE IF EXISTS ${TARGET} WITH (FORCE);`, "supabase_admin");
    createEmptyProject(TARGET);
  };
  const newerAllowed = ["--allow-newer-postgres"];

  emptyTarget();
  const wording = olderBackup("wording", "constraint");
  refused(restore(wording, "owner.txt"), /newer Postgres version\. Nothing was changed/);
  assert.equal(sql(TARGET, "SELECT count(*) FROM auth.users;"), "0");
  const newer = restore(wording, "owner.txt", dbContainer, newerAllowed);
  must(newer, "The restore into a newer version");
  assert.match(newer.stdout, /Rows and rights are equal\. .*check them by hand: constraint \(all\)\.\n$/);
  assert.doesNotMatch(newer.stdout, /fingerprints are equal/);

  emptyTarget();
  const lostRight = restore(olderBackup("lost-right", "policy"), "owner.txt", dbContainer, newerAllowed);
  refused(lostRight, /differs from the backup: policy \(all\)\. Do not use it/);
  assert.equal(lostRight.stdout, "");

  // The backup that fills the throwaway project of the rehearsal (#250): one migration behind, with a sign-in that Supabase Auth
  // can use. It comes from a plain Postgres container of its own, so this also proves that such a backup equals one of Supabase's.
  // After the restore, a release finds that migration, tries it and accepts its declaration.
  const owner = { id: "b2500000-0000-4000-8000-000000000001", email: "rehearsal-owner@local.test", google: "100000000000000000001" };
  const rehearsal = makeSyntheticBackup({
    owner, output: path.join(temp, "rehearsal"), env: { ...base, BACKUP_RECIPIENT_FILE: recipientFile("recipient.txt", recipient) },
  });
  assert.equal(rehearsal.left, migrations.at(-1));
  const [rehearsalFile] = readdirSync(path.join(temp, "rehearsal"));
  emptyTarget();
  must(restore(path.join(temp, "rehearsal", rehearsalFile), "owner.txt"), "The restore of the rehearsal's backup");
  assert.deepEqual(JSON.parse(sql(TARGET, `SELECT json_build_object('id', u.id, 'email', u.email, 'google', i.provider_id,
      'allowed', (SELECT owner_user_id FROM private.owner_allowlist),
      'found', u.instance_id = '00000000-0000-0000-0000-000000000000',
      'readable', num_nulls(u.confirmation_token, u.recovery_token, u.email_change_token_new, u.email_change) = 0)
    FROM auth.users AS u JOIN auth.identities AS i ON i.user_id = u.id`)), { ...owner, allowed: owner.id, found: true, readable: true });
  const releaseStep = (step) => must(run(process.execPath, ["scripts/release/database.mjs", step], { env: {
    ...base, ...machineVariables(), RELEASE_DB_HOST: dbContainer, RELEASE_DB_NAME: TARGET, RELEASE_DB_USER: "postgres", RELEASE_DB_PASSWORD: "postgres",
  } }), `The first release, ${step}`);
  // What the newest migration brings: its new tables, and the tables its declaration says it changes.
  const countTables = (database) => Number(sql(database, "SELECT count(*) FROM pg_tables WHERE schemaname IN ('public', 'private');"));
  const newTables = countTables(SOURCE) - countTables(TARGET);
  const declared = Object.keys(readDeclaration(root, { version: rehearsal.left.split("_")[0] }).tables).length;
  const trial = releaseStep("check");
  assert.match(trial, /Pending: 1\.\n/);
  assert.ok(trial.includes(rehearsal.left));
  assert.ok(trial.includes(`Changed as declared: ${declared}. New: ${newTables}.`), trial);
  assert.match(trial, /Trial run passed and rolled back/);
  // The empty start of the owner's own Faylo (#270): schema, history and sign-in, no entry. Then the first release, a backup by
  // the role that was made before these tables existed, and the owner's first step in the app.
  const start = makeSyntheticBackup({
    owner, emptyStart: true, output: path.join(temp, "start"), env: { ...base, BACKUP_RECIPIENT_FILE: recipientFile("recipient.txt", recipient) },
  });
  assert.match(start.message, /^Dump checked: \d+ tables, still empty: 4 of 4 entry tables\. Encrypted: \d+ KB\.$/);
  const startFile = readdirSync(path.join(temp, "start")).find((name) => name.endsWith(".tar.age"));
  emptyTarget();
  assert.match(must(restore(path.join(temp, "start", startFile), "owner.txt"), "The restore of the empty start"), /All row counts and fingerprints are equal\.\n$/);
  const filled = sql(TARGET, "SELECT schemaname || '.' || tablename FROM pg_tables WHERE schemaname IN ('public', 'private') ORDER BY 1;").split("\n")
    .filter((name) => sql(TARGET, `SELECT EXISTS (SELECT 1 FROM ${name});`) === "t");
  assert.deepEqual(filled, ["private.owner_allowlist", "public.japanese_national_holidays"]);
  assert.equal(sql(TARGET, "SELECT u.id || ' ' || i.provider_id || ' ' || o.owner_user_id FROM auth.users u JOIN auth.identities i ON i.user_id = u.id CROSS JOIN private.owner_allowlist o;"),
    `${owner.id} ${owner.google} ${owner.id}`);

  const startTrial = releaseStep("check");
  assert.match(startTrial, /Pending: 1\.\n/);
  assert.ok(startTrial.includes(`Changed as declared: 0. New: ${newTables}.\nTrial run passed and rolled back`), startTrial);
  assert.match(releaseStep("apply"), /Migrations applied: 1\.\n/);
  assert.match(must(create("start-night", { BACKUP_DB_NAME: TARGET }), "The first backup"), /still empty: 4 of 4 entry tables\./);
  sql(TARGET, `BEGIN; SET LOCAL request.jwt.claim.sub = '${owner.id}'; SET LOCAL request.jwt.claims = '{"sub":"${owner.id}","role":"authenticated"}';
    SET LOCAL ROLE authenticated; SELECT public.set_up_categories('[]'::jsonb); COMMIT;`);
  assert.match(must(create("second-night", { BACKUP_DB_NAME: TARGET }), "The second backup"), /still empty: 3 of 4 entry tables\./);

  process.stdout.write(`Backup round trip passed: ${migrations.length} migrations, ${created.stdout}`);
} finally {
  rmSync(temp, { recursive: true, force: true });
  dropScratch();
}
