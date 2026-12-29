// Makes an encrypted backup that fills a new hosted project. The owner runs it in their own terminal:
//   node tests/backup/rehearsal.mjs --empty-start   the start of the owner's own Faylo: tables, rules and sign-in, no entry (#270, docs/go-live.md)
//   node tests/backup/rehearsal.mjs --invented      invented accounts and entries, for a throwaway project only (#250, docs/rehearsal.md)
// It never looks for a database: it starts a Postgres container of its own, without a published port, in a private network of its
// own, and removes both. No stack on this PC can be reached from there. The newest migration is left out, so that the first
// release has one to apply. Only the sign-in is the owner's, because sign-ups are off.
import { spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { BackupError, connectionFromEnv, POSTGRES_IMAGE, runMain, showDetails } from "../../scripts/backup/lib.mjs";
import { checkMigrationText, listMigrations } from "../../scripts/release/lib.mjs";
import { ask } from "../../scripts/setup/ask.mjs";
import { setUpBackupRole } from "../../scripts/setup/lib.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const PREFIX = "faylo_rehearsal_";
const OWNER = {
  id: { seed: "b2470000-0000-4000-8000-000000000001", question: "Your user id", valid: /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/ },
  email: { seed: "backup-owner@local.test", question: "Your Google email address", valid: /^(?=[\x21-\x7e]{3,254}$)[^\s'"\\$]+@[^\s'"\\$]+$/ },
  google: { seed: "synthetic-google-subject", question: "Your Google number (provider_id)", valid: /^\d{6,255}$/ },
};

// The part of a new Supabase project that Faylo's migrations and its backup use. The auth columns are those that fingerprint.sql
// compares, and those that Supabase Auth needs to find and read a user.
const PROJECT = `CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE service_role NOLOGIN BYPASSRLS;
CREATE SCHEMA auth;
CREATE TABLE auth.users (
  id uuid PRIMARY KEY, instance_id uuid, aud varchar(255), role varchar(255), email varchar(255), email_confirmed_at timestamptz,
  confirmation_token varchar(255), recovery_token varchar(255), email_change_token_new varchar(255), email_change varchar(255),
  last_sign_in_at timestamptz, raw_app_meta_data jsonb, raw_user_meta_data jsonb, created_at timestamptz, updated_at timestamptz,
  banned_until timestamptz, deleted_at timestamptz);
CREATE TABLE auth.identities (
  id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES auth.users (id) ON DELETE CASCADE, provider text NOT NULL, provider_id text NOT NULL,
  identity_data jsonb NOT NULL, last_sign_in_at timestamptz, created_at timestamptz, updated_at timestamptz);
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT coalesce(nullif(current_setting('request.jwt.claim.sub', true), ''), nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid
$$;
GRANT USAGE ON SCHEMA auth TO anon, authenticated, service_role;
GRANT USAGE ON SCHEMA public TO postgres, anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO postgres, anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON SEQUENCES TO postgres, anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON FUNCTIONS TO postgres, anon, authenticated, service_role;
`;
// Supabase Auth finds a user only with this instance id, and cannot read these columns when they are NULL. Its own rows look like this.
const LIKE_AUTH = "UPDATE auth.users SET instance_id = '00000000-0000-0000-0000-000000000000', confirmation_token = '', recovery_token = '', email_change_token_new = '', email_change = '';";
const FACTS = '{"name":{{json .Name}},"ports":{{json .NetworkSettings.Ports}},"networks":{{json .NetworkSettings.Networks}}}';

const FIRST_ENTRY = "INSERT INTO public.accounts ";
// Invented parts of the sign-in rows that nobody types. Google's own name arrives with the first sign-in.
const INVENTED = { "b2470000-0000-4000-8000-000000000002": () => randomUUID(), '{"name":"Synthetic owner"}': () => "{}" };

export function personalSeed(seed, owner, { emptyStart = false } = {}) {
  // The seed writes the sign-in and the approved owner first; everything from the first account on is invented.
  const end = emptyStart ? seed.indexOf(FIRST_ENTRY) : seed.length;
  let text = seed.slice(0, Math.max(end, 0));
  for (const [name, { seed: placeholder, question, valid }] of Object.entries(OWNER)) {
    if (!valid.test(owner[name] ?? "")) throw new BackupError(`${question}: this has an unexpected form.`);
    if (!text.includes(placeholder)) throw new BackupError("tests/backup/seed.sql has changed. The rehearsal's data cannot be made from it.");
    text = text.replaceAll(placeholder, () => owner[name]);
  }
  for (const [invented, value] of emptyStart ? Object.entries(INVENTED) : []) {
    if (!text.includes(invented)) throw new BackupError("tests/backup/seed.sql has changed. The rehearsal's data cannot be made from it.");
    text = text.replaceAll(invented, value);
  }
  return `${text.trimEnd()}\n${LIKE_AUTH}\n`;
}

// Asked once more after the start, before any SQL: it is the container with our random name, in our network only, without an open port.
export function ownContainerProblem(name, facts) {
  const open = Object.values(facts?.ports ?? {}).some((bindings) => bindings?.length > 0);
  const own = name.startsWith(PREFIX) && facts?.name === `/${name}` && Object.keys(facts.networks ?? {}).join() === name && !open;
  return own ? null : "The database that answered is not the generator's own. Nothing was changed. Report this line.";
}

function docker(args, { input, env = {} } = {}) {
  const result = spawnSync("docker", args, { encoding: "utf8", input, maxBuffer: 64 * 1024 * 1024, env: { ...process.env, ...env } });
  if (!result.error && result.status === 0) return result.stdout;
  showDetails(result.stderr ?? String(result.error));
  throw new BackupError(args[0] === "exec" ? "A step in the generator's own database failed. Report this line." : "The generator could not start its own database. Is Docker running?");
}

function withOwnPostgres(action) {
  const name = `${PREFIX}${randomBytes(6).toString("hex")}`;
  const password = randomBytes(24).toString("hex");
  // The backup scripts speak without TLS only to a name of this form. It exists in the private network and nowhere else.
  const host = `supabase_db_rehearsal-${name.slice(PREFIX.length)}`;
  try {
    docker(["network", "create", "--internal", name]);
    // The data lies in memory, so nothing stays on the disk.
    const container = docker(["run", "--detach", "--rm", "--name", name, "--network", name, "--network-alias", host,
      "--tmpfs", "/var/lib/postgresql/data", "--env", "POSTGRES_PASSWORD", POSTGRES_IMAGE], { env: { POSTGRES_PASSWORD: password } }).trim();
    if (!/^[0-9a-f]{64}$/.test(container)) throw new BackupError("The generator could not start its own database.");
    const problem = ownContainerProblem(name, JSON.parse(docker(["inspect", "--format", FACTS, container])));
    if (problem) throw new BackupError(problem);
    // Over TCP: during its first start the image runs a temporary server that listens on the socket only.
    docker(["exec", container, "sh", "-c", "for i in $(seq 60); do pg_isready -q -h 127.0.0.1 -U postgres && exit 0; sleep 1; done; exit 1"]);
    return action({ container, host, network: name, password });
  } finally {
    // By our own random name, also when the start failed halfway.
    for (const args of [["rm", "--force", "--volumes", name], ["network", "rm", name]]) spawnSync("docker", args, { stdio: "ignore" });
  }
}

export function makeSyntheticBackup({ owner, output, emptyStart = false, env = process.env }) {
  const read = (file) => readFileSync(path.join(root, file), "utf8");
  const seed = personalSeed(read("tests/backup/seed.sql"), owner, { emptyStart });
  const migrations = listMigrations(root);
  const newest = migrations.pop();
  checkMigrationText(newest.file, read(`supabase/migrations/${newest.file}`));

  return withOwnPostgres(({ container, host, network, password }) => {
    const sql = (input) => docker(["exec", "-i", container, "psql", "-X", "-q", "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-d", "postgres"], { input });
    sql(PROJECT);
    for (const { file } of migrations) sql(read(`supabase/migrations/${file}`));
    sql(`CREATE SCHEMA supabase_migrations;
      CREATE TABLE supabase_migrations.schema_migrations (version text PRIMARY KEY, statements text[], name text);
      INSERT INTO supabase_migrations.schema_migrations (version, name) VALUES ${migrations.map(({ version, name }) => `('${version}', '${name}')`).join(", ")};`);
    sql(seed);

    const { password: backupPassword } = setUpBackupRole(connectionFromEnv("SETUP_DB", {
      SETUP_DB_HOST: host, SETUP_DB_USER: "postgres", SETUP_DB_PASSWORD: password, BACKUP_DOCKER_NETWORK: network,
    }));
    const created = spawnSync(process.execPath, ["scripts/backup/create.mjs"], { cwd: root, encoding: "utf8", env: {
      ...env, BACKUP_DB_HOST: host, BACKUP_DB_PORT: "", BACKUP_DB_NAME: "", BACKUP_DB_USER: "faylo_backup", BACKUP_DB_PASSWORD: backupPassword,
      BACKUP_DOCKER_NETWORK: network, BACKUP_OUTPUT_DIR: output,
    } });
    if (created.error || created.status !== 0) throw new BackupError((created.stderr ?? "").replace("::error::", "").trim() || "The backup could not be made.");
    return { message: created.stdout.trim(), left: newest.file };
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await runMain(async () => {
    const words = process.argv.slice(2);
    // Said on purpose: invented entries in the owner's own Faylo could never be deleted.
    if (words.length !== 1 || !["--empty-start", "--invented"].includes(words[0])) {
      throw new BackupError("Usage: node tests/backup/rehearsal.mjs --empty-start (your own Faylo) or --invented (a throwaway project only)");
    }
    if (!process.stdin.isTTY || !process.stdout.isTTY) throw new BackupError("Run this in your own terminal, not through another program: it asks for your sign-in data.");
    const emptyStart = words[0] === "--empty-start";
    const folder = emptyStart ? "faylo-start" : "faylo-rehearsal";
    const output = path.join(homedir(), folder);
    if (existsSync(output) && readdirSync(output).length > 0) throw new BackupError(`The folder ${folder} in your home folder is not empty. Delete it first.`);
    const owner = {};
    for (const [name, { question, valid }] of Object.entries(OWNER)) owner[name] = await ask(question, { valid: (answer) => valid.test(answer), hint: "This has an unexpected form. Copy it again from the SQL Editor." });
    const { message, left } = makeSyntheticBackup({ owner, output, emptyStart, env: { ...process.env, AGE_BIN: process.env.AGE_BIN || path.join(homedir(), "faylo-tools/age") } });
    const file = readdirSync(output).find((name) => name.endsWith(".tar.age"));
    process.stdout.write(`${message}\nLeft out on purpose, for the first release: ${left}\nThe file is in ~/${folder}: ${file}\n`);
  });
}
