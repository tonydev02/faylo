// `npm run test:release`: the stages of a release in the workflow's order, on synthetic data, with a forced failure at each step (#248).
// It makes two scratch databases inside the disposable test stack and drops them again. Vercel, the app and GitHub are stand-ins.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { checkExposedSchemas, checkSignUps, checkStrangerRefused } from "../../scripts/release/hosted.mjs";
import { machineVariables, requireDisposableTarget, resolveWorkdir } from "../target-guard.mjs";
import { NEXT, PREVIOUS, startFakeApp, TOKEN } from "./fake-app.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const SOURCE = "faylo_release_source";
const TARGET = "faylo_release_target";
const REST = "faylo_release_rest";
const { dbContainer, apiUrl, publishableKey } = await requireDisposableTarget({ workdir: resolveWorkdir() });

function must(command, args, input) {
  const result = spawnSync(command, args, { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024, input });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} failed:\n${result.stderr}`);
  return result.stdout;
}
// Local superuser password of every Supabase development stack, not a secret.
const inContainer = (args, input) => must("docker", ["exec", "-i", "-e", "PGPASSWORD=postgres", dbContainer, ...args], input);
const sql = (database, input, user = "postgres") => inContainer(["psql", "-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1", "-h", "127.0.0.1", "-U", user, "-d", database], input).trim();
const dropScratch = () => sql("postgres", `DROP DATABASE IF EXISTS ${TARGET} WITH (FORCE);\nDROP DATABASE IF EXISTS ${SOURCE} WITH (FORCE);\nDROP ROLE IF EXISTS faylo_backup;`, "supabase_admin");
const removeRest = () => spawnSync("docker", ["rm", "--force", REST], { encoding: "utf8" });

// A data API of the test's own on the scratch database, so that wrong settings can be tried without touching the shared stack.
async function withDataApi(schemas, action) {
  removeRest();
  const image = must("docker", ["inspect", "-f", "{{.Config.Image}}", dbContainer.replace("supabase_db_", "supabase_rest_")]).trim();
  const network = must("docker", ["inspect", "-f", "{{range $name, $value := .NetworkSettings.Networks}}{{$name}} {{end}}", dbContainer]).trim().split(" ")[0];
  // The local development password of every Supabase stack, not a secret.
  must("docker", ["run", "--detach", "--rm", "--name", REST, "--network", network, "--publish", "127.0.0.1::3000",
    "--env", `PGRST_DB_URI=postgresql://authenticator:postgres@${dbContainer}:5432/${TARGET}`, "--env", `PGRST_DB_SCHEMAS=${schemas}`, "--env", "PGRST_DB_ANON_ROLE=anon", image]);
  try {
    const origin = `http://${must("docker", ["port", REST, "3000/tcp"]).trim().split("\n")[0]}`;
    const deadline = Date.now() + 30_000;
    while (!(await fetch(`${origin}/accounts?select=id&limit=1`).then((response) => response.status < 500, () => false))) {
      assert.ok(Date.now() < deadline, "the test's own data API answers within 30 seconds");
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    // The hosted gateway adds /rest/v1; this container has no gateway.
    await action((address, options) => fetch(address.replace("/rest/v1/", "/"), options), { url: origin, key: publishableKey });
  } finally {
    removeRest();
  }
}

function createSource() {
  sql("postgres", `CREATE DATABASE ${SOURCE} OWNER postgres TEMPLATE template0;`, "supabase_admin");
  sql(SOURCE, inContainer(["pg_dump", "-h", "127.0.0.1", "-U", "supabase_admin", "-d", "postgres", "--schema-only", "--schema=auth"]), "supabase_admin");
  sql(SOURCE, `GRANT USAGE ON SCHEMA public TO postgres, anon, authenticated, service_role;
    ${["TABLES", "SEQUENCES", "FUNCTIONS"].map((kind) => `ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON ${kind} TO postgres, anon, authenticated, service_role;`).join("\n")}`, "supabase_admin");
  const folder = path.join(root, "supabase/migrations");
  const names = readdirSync(folder).filter((name) => name.endsWith(".sql")).sort();
  for (const name of names) sql(SOURCE, readFileSync(path.join(folder, name), "utf8"));
  sql(SOURCE, `CREATE SCHEMA supabase_migrations;
    CREATE TABLE supabase_migrations.schema_migrations (version text PRIMARY KEY, statements text[], name text);
    INSERT INTO supabase_migrations.schema_migrations (version, name) VALUES
    ${names.map((name) => `('${name.split("_")[0]}', '${name.slice(name.indexOf("_") + 1, -4)}')`).join(",\n")};`);
  sql(SOURCE, readFileSync(path.join(root, "tests/backup/seed.sql"), "utf8"));
  return names.at(-1).split("_")[0];
}

const temp = mkdtempSync(path.join(tmpdir(), "faylo-release-test-"));
const FIRST = "20991230000000";
const SECOND = "20991231000000";

// A copy of the repository's migrations plus the given extra ones.
function codeWith(name, extra, declarations = {}) {
  const folder = path.join(temp, name);
  mkdirSync(path.join(folder, "supabase/release"), { recursive: true });
  cpSync(path.join(root, "supabase/migrations"), path.join(folder, "supabase/migrations"), { recursive: true });
  for (const [version, text] of Object.entries(extra)) writeFileSync(path.join(folder, `supabase/migrations/${version}_synthetic.sql`), text);
  for (const [version, value] of Object.entries(declarations)) writeFileSync(path.join(folder, `supabase/release/${version}.json`), JSON.stringify(value));
  return folder;
}

const tags = [];
const github = createServer((request, response) => {
  let body = "";
  request.on("data", (part) => { body += part; });
  request.on("end", () => {
    if (request.method === "POST") tags.push(JSON.parse(body));
    response.writeHead(request.method === "POST" ? 201 : 200, { "Content-Type": "application/json" }).end("[]");
  });
});

try {
  dropScratch();
  const lastReal = createSource();
  const password = randomBytes(24).toString("hex");
  sql(SOURCE, readFileSync(path.join(root, "scripts/backup/backup-role.sql"), "utf8"));
  sql(SOURCE, `ALTER ROLE faylo_backup PASSWORD '${password}';`);
  must("scripts/backup/install-age.sh", [path.join(temp, "bin")]);
  must(path.join(temp, "bin/age-keygen"), ["-o", path.join(temp, "key.txt")]);
  const recipient = must(path.join(temp, "bin/age-keygen"), ["-y", path.join(temp, "key.txt")]).trim();
  // The backup reads its public key from a file (#247). This synthetic key replaces the owner's committed one.
  const recipientFile = path.join(temp, "recipient.txt");
  writeFileSync(recipientFile, `${recipient}\n`);
  const network = must("docker", ["inspect", "-f", "{{range $name, $value := .NetworkSettings.Networks}}{{$name}} {{end}}", dbContainer]).trim().split(" ")[0];
  await new Promise((resolve) => github.listen(0, "127.0.0.1", resolve));

  const ADD_COLUMN = "ALTER TABLE public.accounts ADD COLUMN synthetic_note text;\nUPDATE public.accounts SET synthetic_note = name;";
  const DECLARED = { tables: { "public.accounts": "content" }, checks: [{ name: "every account has its note", sql: "SELECT count(*) = 0 FROM public.accounts WHERE synthetic_note IS DISTINCT FROM name" }] };
  const code = {
    same: codeWith("same", {}),
    good: codeWith("good", { [FIRST]: ADD_COLUMN, [SECOND]: "CREATE TABLE private.synthetic_empty (id integer);" }, { [FIRST]: DECLARED }),
    undeclared: codeWith("undeclared", { [FIRST]: ADD_COLUMN }),
    // The second file fails after the first one worked: the first must be gone too. Its error quotes a value.
    broken: codeWith("broken", { [FIRST]: ADD_COLUMN, [SECOND]: "SELECT name::integer FROM public.accounts;" }, { [FIRST]: DECLARED }),
    lost: codeWith("lost", { [FIRST]: "DELETE FROM public.user_preferences;" }, { [FIRST]: { tables: { "public.user_preferences": "content" } } }),
    open: codeWith("open", { [FIRST]: "CREATE TABLE public.synthetic_open (id integer);" }),
    writing: codeWith("writing", { [FIRST]: "SELECT 1;" }, { [FIRST]: { checks: [{ name: "a check that writes", sql: "SELECT lo_create(0) IS NOT NULL" }] } }),
    hidden: codeWith("hidden", { [FIRST]: `${ADD_COLUMN} COMMIT;` }, { [FIRST]: DECLARED }),
    concurrent: codeWith("concurrent", { [FIRST]: "CREATE INDEX CONCURRENTLY synthetic_index ON public.accounts (name);" }),
    deferred: codeWith("deferred", { [FIRST]: "CREATE TABLE private.synthetic_a (id integer PRIMARY KEY);\nCREATE TABLE private.synthetic_b (a integer REFERENCES private.synthetic_a DEFERRABLE INITIALLY DEFERRED);\nINSERT INTO private.synthetic_b VALUES (1);" }),
  };

  // The jobs of release.yml in their order. tests/release-workflow.test.mjs checks that the workflow has the same order.
  async function release({ check = "good", apply = check, backupPassword = password, app = {}, previous = lastReal, restored = false }) {
    sql("postgres", `DROP DATABASE IF EXISTS ${TARGET} WITH (FORCE);\nCREATE DATABASE ${TARGET} OWNER postgres TEMPLATE ${SOURCE};`, "supabase_admin");
    const fake = await startFakeApp(app);
    const summary = path.join(fake.root, "summary.md");
    const log = [];
    const results = {};
    const outputs = {};
    const job = async (name, script, args, env) => {
      if (Object.values(results).some((result) => result !== "success") && name !== "result") {
        results[name] = "skipped";
        return;
      }
      const output = path.join(fake.root, `${name}.out`);
      const child = spawn(process.execPath, [script, ...args], { cwd: root, env: {
        PATH: process.env.PATH, HOME: process.env.HOME, ...(process.env.DOCKER_HOST ? { DOCKER_HOST: process.env.DOCKER_HOST } : {}),
        BACKUP_DOCKER_NETWORK: network, GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: summary, RELEASE_RETRY_MS: "10", ...env,
      } });
      child.stdout.on("data", (part) => log.push(part));
      child.stderr.on("data", (part) => log.push(part));
      results[name] = await new Promise((resolve) => child.on("close", resolve)) === 0 ? "success" : "failure";
      if (existsSync(output)) for (const line of readFileSync(output, "utf8").split("\n").filter(Boolean)) outputs[line.split("=")[0]] = line.split("=")[1];
    };
    const database = { ...machineVariables(), RELEASE_DB_HOST: dbContainer, RELEASE_DB_NAME: TARGET, RELEASE_DB_USER: "postgres", RELEASE_DB_PASSWORD: "postgres", RELEASE_PREVIOUS_MIGRATION: previous, RELEASE_DATABASE_RESTORED: String(restored) };
    await job("backup", "scripts/backup/create.mjs", [], {
      BACKUP_DB_HOST: dbContainer, BACKUP_DB_NAME: TARGET, BACKUP_DB_USER: "faylo_backup", BACKUP_DB_PASSWORD: backupPassword,
      BACKUP_RECIPIENT_FILE: recipientFile, BACKUP_OUTPUT_DIR: path.join(fake.root, "backup"), AGE_BIN: path.join(temp, "bin/age"),
    });
    await job("pre-checks", "scripts/release/database.mjs", ["check", "--root", code[check]], database);
    await job("app-check", "scripts/release/app.mjs", ["check", "--root", fake.root], fake.env);
    await job("database", "scripts/release/database.mjs", ["apply", "--root", code[apply]], database);
    await job("app", "scripts/release/app.mjs", ["deploy", "--root", fake.root], fake.env);
    const before = tags.length;
    const stages = { ...results };
    await job("result", "scripts/release/result.mjs", [], {
      RESULT_BACKUP: results.backup, RESULT_PRE_CHECKS: results["pre-checks"], RESULT_APP_CHECK: results["app-check"], RESULT_DATABASE: results.database, RESULT_APP: results.app,
      DATABASE_CHANGED: outputs.changed ?? "", APP_STATE: outputs.state ?? "", GITHUB_API_URL: `http://127.0.0.1:${github.address().port}`, GITHUB_REPOSITORY: "someone/code",
      GITHUB_SHA: "0123456789012345678901234567890123456789", GITHUB_TOKEN: "synthetic-github-token",
    });
    const text = `${log.join("")}${existsSync(summary) ? readFileSync(summary, "utf8") : ""}`;
    for (const secret of [password, dbContainer, TARGET, TOKEN, fake.origin, "synthetic-github-token", "synthetic248", "Backup dollars", "Backup cash", "backup-owner@local.test", "invalid input syntax"]) {
      assert.equal(text.includes(secret), false, `the log holds ${secret}`);
    }
    assert.doesNotMatch(text, /[0-9a-f]{64}/, "the log holds a fingerprint");
    const state = fake.state();
    fake.close();
    return {
      stages, result: results.result, text, calls: state.calls.map((call) => call.split(" ")[0]), live: state.current, tagged: tags.length - before,
      last: sql(TARGET, "SELECT max(version) FROM supabase_migrations.schema_migrations;"),
      column: sql(TARGET, "SELECT count(*) FROM information_schema.columns WHERE table_name = 'accounts' AND column_name = 'synthetic_note';"),
    };
  }

  const scenarios = {
    async "1. a release with migrations goes through and is marked"() {
      const run = await release({});
      assert.deepEqual(run.stages, { backup: "success", "pre-checks": "success", "app-check": "success", database: "success", app: "success" }, run.text);
      assert.equal(run.result, "success", run.text);
      assert.deepEqual([run.last, run.column, run.live, run.tagged], [SECOND, "1", NEXT, 1]);
      assert.match(run.text, /Pending: 2\./);
      assert.match(run.text, /Trial run passed and rolled back/);
      assert.match(run.text, /Tables unchanged: \d+\. Changed as declared: 1\. New: 1\./);
      assert.match(run.text, /May change: public\.accounts \(values\)\./);
      assert.match(tags.at(-1).ref, /^refs\/tags\/release-\d{8}-1$/);
    },
    async "2. a failed backup stops everything"() {
      const run = await release({ backupPassword: "wrong" });
      assert.deepEqual(run.stages, { backup: "failure", "pre-checks": "skipped", "app-check": "skipped", database: "skipped", app: "skipped" });
      assert.deepEqual([run.last, run.live, run.tagged, run.calls.length], [lastReal, PREVIOUS, 0, 0]);
      assert.match(run.text, /Nothing was changed/);
    },
    async "3. the trial run finds what a migration must not do, and leaves nothing behind"() {
      for (const [name, message] of [
        ["undeclared", /without a declaration: public\.accounts\./], ["lost", /without a declaration: public\.user_preferences\./],
        ["open", /These checks failed: .*row level security/], ["writing", /A release check tried to write/],
        ["hidden", /starts or ends a transaction itself/], ["concurrent", /cannot run inside a transaction/], ["deferred", /refused a release step \(code 23503\)/],
      ]) {
        const run = await release({ check: name });
        assert.equal(run.stages["pre-checks"], "failure", name);
        assert.match(run.text, message, name);
        assert.deepEqual([run.last, run.column, run.live, run.tagged], [lastReal, "0", PREVIOUS, 0], name);
        assert.equal(sql(TARGET, "SELECT count(*) FROM public.user_preferences;"), "1", name);
      }
    },
    async "4. a migration that fails halfway changes nothing, in the trial and in the real run"() {
      const trial = await release({ check: "broken" });
      assert.equal(trial.stages["pre-checks"], "failure");
      assert.match(trial.text, new RegExp(`${SECOND}_synthetic\\.sql was refused \\(code 22P02\\)`));
      assert.deepEqual([trial.last, trial.column], [lastReal, "0"]);
      const real = await release({ check: "good", apply: "broken" });
      assert.deepEqual([real.stages.database, real.stages.app], ["failure", "skipped"]);
      assert.deepEqual([real.last, real.column, real.live, real.tagged], [lastReal, "0", PREVIOUS, 0]);
      assert.match(real.text, /Nothing was changed: the release stopped at the database, which is as before/);
      assert.doesNotMatch(real.text, /needs the owner/);
    },
    async "5. a failed post-check stops before the app and asks for the owner"() {
      const run = await release({ check: "good", apply: "undeclared" });
      assert.deepEqual([run.stages.database, run.stages.app], ["failure", "skipped"]);
      assert.deepEqual([run.last, run.live, run.tagged], [FIRST, PREVIOUS, 0]);
      assert.match(run.text, /The database was changed, but its check failed/);
      assert.match(run.text, /never restored automatically: that needs the owner/);
    },
    async "6. a failed app check stops before the database"() {
      const run = await release({ app: { fail: ["build"] } });
      assert.deepEqual([run.stages["app-check"], run.stages.database], ["failure", "skipped"]);
      assert.deepEqual([run.last, run.live], [lastReal, PREVIOUS]);
    },
    async "7. a failed upload keeps the previous app"() {
      const run = await release({ app: { fail: ["deploy"] } });
      assert.equal(run.stages.app, "failure");
      assert.deepEqual([run.last, run.live, run.tagged], [SECOND, PREVIOUS, 0]);
      assert.equal(run.calls.includes("rollback"), false);
      assert.match(run.text, /needs the owner/);
    },
    async "8. a failed smoke test brings the previous app back"() {
      const run = await release({ app: { broken: NEXT } });
      assert.equal(run.stages.app, "failure");
      assert.ok(run.calls.includes("rollback"));
      assert.deepEqual([run.last, run.live, run.tagged], [SECOND, PREVIOUS, 0]);
      assert.match(run.text, /The previous version of the app is live/);
      assert.match(run.text, /needs the owner/);
    },
    async "9. a release without a migration changes only the app"() {
      const run = await release({ check: "same" });
      assert.equal(run.result, "success", run.text);
      assert.deepEqual([run.last, run.live, run.tagged], [lastReal, NEXT, 1]);
      assert.match(run.text, /Pending: 0\./);
    },
    async "9b. after a restore the missing migrations are applied only when the owner says so"() {
      const refused = await release({ previous: SECOND });
      assert.equal(refused.stages["pre-checks"], "failure");
      assert.match(refused.text, /behind the last release/);
      const allowed = await release({ previous: SECOND, restored: true });
      assert.equal(allowed.result, "success", allowed.text);
      assert.deepEqual([allowed.last, allowed.live], [SECOND, NEXT]);
    },
  };
  for (const [name, scenario] of Object.entries(scenarios)) {
    await scenario();
    process.stdout.write(`ok ${name}\n`);
  }

  // The same questions as on the hosted project, asked to the test stack's real servers. Its data API exposes only `public`.
  const target = { url: apiUrl, key: publishableKey };
  await checkExposedSchemas(target);
  await checkStrangerRefused(target);
  // The local Auth server allows sign-ups, so the check must refuse it, and for that reason.
  await assert.rejects(checkSignUps(target), /Sign-ups are open/);

  // Wrong settings, on a data API of the test's own.
  await withDataApi("public", async (ask, own) => {
    await checkExposedSchemas(own, ask);
    await checkStrangerRefused(own, ask);
    sql(TARGET, "GRANT SELECT ON public.accounts TO anon;");
    await assert.rejects(checkStrangerRefused(own, ask), /did not refuse a stranger/);
    sql(TARGET, "REVOKE SELECT ON public.accounts FROM anon;");
    await checkStrangerRefused(own, ask);
  });
  for (const schemas of ["public,auth", "public,private"]) {
    await withDataApi(schemas, async (ask, own) => {
      await assert.rejects(checkExposedSchemas(own, ask), /more than the public schema/, schemas);
    });
  }
  process.stdout.write("ok 10. the real data API and Auth server are understood; an extra schema, a readable table and open sign-ups are found\n");

  // The catalogue checks can fail: one opened object at a time, each inside a rolled-back transaction.
  const security = readFileSync(path.join(root, "scripts/release/security.sql"), "utf8");
  const failing = (change) => sql(SOURCE, `BEGIN;\n${change}\n${security}\nROLLBACK;`).split("\n").filter(Boolean).map((line) => JSON.parse(line)).filter((check) => check.ok !== true).map((check) => check.name);
  assert.deepEqual(failing("SELECT 1 WHERE false;"), []);
  const probes = {
    "ALTER TABLE public.accounts NO FORCE ROW LEVEL SECURITY;": "every table forces row level security",
    "CREATE POLICY probe ON public.accounts FOR SELECT TO authenticated USING (true);": "every policy uses the common rule",
    "GRANT TRUNCATE ON public.accounts TO authenticated;": "a signed-in user has no right that row level security does not cover",
    "CREATE VIEW public.probe AS SELECT 1 AS id; REVOKE ALL ON public.probe FROM anon;": "no view bypasses row level security",
    "GRANT SELECT ON public.accounts TO anon;": "a stranger has no right on any table or view",
    "GRANT EXECUTE ON FUNCTION public.budgets_in_effect(date) TO anon;": "a stranger can run no function",
    "GRANT SELECT ON private.owner_allowlist TO authenticated;": "a signed-in user has no right on private tables",
    "CREATE FUNCTION private.probe() RETURNS integer LANGUAGE sql SECURITY DEFINER SET search_path = '' AS 'SELECT 1'; REVOKE ALL ON FUNCTION private.probe() FROM PUBLIC; GRANT EXECUTE ON FUNCTION private.probe() TO authenticated;": "only two private functions run with raised rights",
    "ALTER FUNCTION public.set_default_budget(uuid, numeric) RESET search_path;": "every function with raised rights pins its search path",
    "CREATE FUNCTION public.probe() RETURNS integer LANGUAGE sql AS 'SELECT 1'; REVOKE ALL ON FUNCTION public.probe() FROM PUBLIC, anon;": "every function checks the owner",
    "DELETE FROM private.owner_allowlist;": "exactly one owner is approved",
  };
  for (const [change, name] of Object.entries(probes)) assert.ok(failing(change).includes(name), `${name}: not found by its check`);
  process.stdout.write(`ok 11. each of ${Object.keys(probes).length} opened doors is found\n`);
} finally {
  removeRest();
  github.close();
  rmSync(temp, { recursive: true, force: true });
  dropScratch();
}
