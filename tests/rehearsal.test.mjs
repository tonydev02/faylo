import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { checkMigrationText, listMigrations, readDeclaration } from "../scripts/release/lib.mjs";
import { ownContainerProblem, personalSeed } from "./backup/rehearsal.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
const owner = { id: "b2500000-0000-4000-8000-000000000001", email: "rehearsal-owner@local.test", google: "100000000000000000001" };

test("the rehearsal's data gets the owner's sign-in in every place (#250)", () => {
  const seed = read("tests/backup/seed.sql");
  const text = personalSeed(seed, owner);
  for (const old of ["b2470000-0000-4000-8000-000000000001", "backup-owner@local.test", "synthetic-google-subject"]) {
    assert.ok(seed.includes(old), old);
    assert.equal(text.includes(old), false, old);
  }
  for (const value of Object.values(owner)) assert.ok(text.includes(value), value);
  // Without these Supabase Auth does not find the user, or cannot read the row.
  assert.match(text, /UPDATE auth\.users SET instance_id = '00000000-0000-0000-0000-000000000000', confirmation_token = '', recovery_token = '', email_change_token_new = '', email_change = '';\s*$/);
});

test("a typed value cannot carry SQL (#250)", () => {
  const seed = read("tests/backup/seed.sql");
  for (const wrong of [{ id: "not-an-id" }, { email: "a'b@local.test" }, { email: "no-address" }, { google: "12 34567" }, { google: "" },
    { email: `${"a".repeat(250)}@local.test` }, { email: "a\u200bb@local.test" }]) {
    assert.throws(() => personalSeed(seed, { ...owner, ...wrong }), /unexpected form/, JSON.stringify(wrong));
  }
  assert.throws(() => personalSeed("SELECT 1;", owner), /has changed/);
});

test("the empty start holds the owner's sign-in and no entry (#270)", () => {
  const text = personalSeed(read("tests/backup/seed.sql"), owner, { emptyStart: true });
  assert.deepEqual([...text.matchAll(/^\s*INSERT INTO (\S+)/gm)].map((match) => match[1]), ["auth.users", "auth.identities", "private.owner_allowlist"]);
  assert.doesNotMatch(text, /public\.|b2470000|backup-owner|synthetic-google-subject|"Synthetic owner"/);
  assert.match(text, /'\{"provider":"google","providers":\["google"\]\}', '\{\}', now\(\), now\(\)\)/);
  for (const value of Object.values(owner)) assert.ok(text.includes(value), value);
  assert.match(text, /UPDATE auth\.users SET instance_id = '00000000-0000-0000-0000-000000000000'/);
  assert.throws(() => personalSeed("SELECT 1;", owner, { emptyStart: true }), /has changed/);
});

test("the generator wants to be told which backup to make (#270)", (t) => {
  for (const words of [[], ["--empty"], ["--empty-start", "--invented"]]) {
    const { result, calls } = withStubs(t, ["tests/backup/rehearsal.mjs", ...words]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Usage: node tests\/backup\/rehearsal\.mjs --empty-start \(your own Faylo\) or --invented/);
    assert.deepEqual(calls, []);
  }
});

test("an over-long email is refused before any program starts (#270)", (t) => {
  const long = `${"a".repeat(250)}@local.test`;
  const run = `import(${JSON.stringify(new URL("./backup/rehearsal.mjs", import.meta.url).href)}).then((all) => all.makeSyntheticBackup({ owner: ${JSON.stringify({ ...owner, email: long })}, output: "unused" }))
    .catch((error) => { process.stderr.write(error.message); process.exitCode = 1; });`;
  const { result, calls } = withStubs(t, ["-e", run]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Your Google email address: this has an unexpected form\./);
  assert.deepEqual(calls, []);
});

test("the newest migration can be the first release's migration (#250)", () => {
  const newest = listMigrations(root).at(-1);
  assert.doesNotThrow(() => checkMigrationText(newest.file, read(`supabase/migrations/${newest.file}`)));
});

test("the account icons migration declares what it changes (#250)", () => {
  assert.deepEqual(readDeclaration(root, { version: "20261229000000" }).tables, { "public.accounts": "content" });
});

// Runs code with stand-ins for docker, npx and supabase as the only programs it can find. Each call is written down.
function withStubs(t, args, facts = null) {
  const folder = mkdtempSync(path.join(tmpdir(), "faylo-rehearsal-test-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const log = path.join(folder, "calls.jsonl");
  for (const tool of ["docker", "npx", "supabase"]) {
    writeFileSync(path.join(folder, tool), `#!${process.execPath}
const { appendFileSync, readFileSync } = require("node:fs");
const args = process.argv.slice(2);
appendFileSync(${JSON.stringify(log)}, JSON.stringify([${JSON.stringify(tool)}, ...args]) + "\\n");
if (args[0] === "run" && args.includes("--detach")) process.stdout.write("ab".repeat(32) + "\\n");
if (args[0] === "inspect") {
  const started = readFileSync(${JSON.stringify(log)}, "utf8").split("\\n").filter(Boolean).map((line) => JSON.parse(line)).find((call) => call.includes("--detach"));
  const name = started[started.indexOf("--name") + 1];
  process.stdout.write(JSON.stringify(${JSON.stringify(facts)} ?? { name: "/" + name, ports: { "5432/tcp": null }, networks: { [name]: {} } }));
}
`);
    chmodSync(path.join(folder, tool), 0o700);
  }
  const result = spawnSync(process.execPath, args, { cwd: root, encoding: "utf8", stdio: "pipe", env: { PATH: folder, HOME: folder } });
  return { result, calls: existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line)) : [] };
}
const generate = `import(${JSON.stringify(new URL("./backup/rehearsal.mjs", import.meta.url).href)}).then((all) => all.makeSyntheticBackup({ owner: ${JSON.stringify(owner)}, output: "unused" }))
  .catch((error) => { process.stderr.write(error.message); process.exitCode = 1; });`;

test("without a terminal the generator starts no program at all (#250)", (t) => {
  const { result, calls } = withStubs(t, ["tests/backup/rehearsal.mjs", "--empty-start"]);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /in your own terminal/);
  assert.equal(result.stdout, "");
  assert.deepEqual(calls, []);
});

test("the generator talks only to the container it started, and removes it (#250)", (t) => {
  const { result, calls } = withStubs(t, ["-e", generate]);
  // The stand-in is no database, so the run ends at the first answer that matters.
  assert.match(result.stderr, /needs the postgres user/);
  const [, ...create] = calls[0];
  const name = create.at(-1);
  assert.deepEqual(create, ["network", "create", "--internal", name]);
  assert.match(name, /^faylo_rehearsal_[0-9a-f]{12}$/);
  assert.ok(calls.every(([tool]) => tool === "docker"), "no npx and no supabase");
  for (const [, action, ...rest] of calls) {
    if (action === "exec") assert.ok(rest.includes("ab".repeat(32)), "exec names the started container by its id");
    if (action === "run") {
      assert.equal(rest[rest.indexOf("--network") + 1], name);
      assert.equal(rest.some((word) => /^(-p|--publish|-P|--publish-all)/.test(word)), false, "no port is published");
    }
  }
  assert.ok(calls.some(([, action]) => action === "exec"));
  assert.equal(calls.flat().some((word) => /supabase_db_faylo|5432[0-9]/.test(word)), false, "nothing names the default stack");
  for (const value of Object.values(owner)) assert.equal(JSON.stringify(calls).includes(value), false, "a typed value is in a process argument");
  assert.deepEqual(calls.slice(-2).map((call) => call.slice(1)), [["rm", "--force", "--volumes", name], ["network", "rm", name]]);
});

test("the default stack's container or a published port is refused before any SQL (#250)", (t) => {
  for (const facts of [
    { name: "/supabase_db_faylo", ports: { "5432/tcp": null }, networks: { supabase_network_faylo: {} } },
    { name: "/supabase_db_faylo", ports: { "5432/tcp": [{ HostIp: "0.0.0.0", HostPort: "54322" }] }, networks: { supabase_network_faylo: {} } },
  ]) {
    const { result, calls } = withStubs(t, ["-e", generate], facts);
    assert.match(result.stderr, /not the generator's own/);
    assert.equal(calls.some(([, action]) => action === "exec"), false);
  }
  const name = "faylo_rehearsal_0123456789ab";
  const good = { name: `/${name}`, ports: { "5432/tcp": null }, networks: { [name]: {} } };
  assert.equal(ownContainerProblem(name, good), null);
  assert.ok(ownContainerProblem(name, { ...good, ports: { "5432/tcp": [{ HostPort: "54322" }] } }));
  assert.ok(ownContainerProblem(name, { ...good, networks: { [name]: {}, supabase_network_faylo: {} } }));
  assert.ok(ownContainerProblem("supabase_db_faylo", { ...good, name: "/supabase_db_faylo", networks: { supabase_db_faylo: {} } }));
});

test("the generator knows no Supabase stack (#250)", () => {
  assert.doesNotMatch(read("tests/backup/rehearsal.mjs"), /target-guard|npx|--workdir|FAYLO_SUPABASE_WORKDIR|5432\d/);
});

test("the runbook quotes the messages that the scripts really print (#250)", () => {
  const runbook = read("docs/rehearsal.md");
  for (const [file, messages] of Object.entries({
    "scripts/setup/setup.mjs": ["The read-only backup role was made.", "The backup role can sign in and is read-only.", "Eight settings were saved in GitHub.", "Six settings were saved in GitHub."],
    "scripts/backup/lib.mjs": ["The database answered, but it holds no Faylo data yet. Nothing was stored.", "The database password was refused.", "The database did not answer."],
    "scripts/backup/restore.mjs": ["All row counts and fingerprints are equal."],
    "scripts/release/note.mjs": ["A release starts from main only.", "All nine required checks passed on this commit.", "Dry run: nothing was changed.", "No new migration since the last release."],
    "scripts/release/hosted.mjs": ["Sign-ups are off, Email and Phone are off, only the public schema is exposed, a stranger is refused.", "Other ways to sign in than Google are on, for example Email."],
    "scripts/backup/create.mjs": ["Dump checked: "],
    "scripts/backup/store.mjs": ["Backup stored. Kept: "],
    "scripts/release/database.mjs": ["Trial run passed and rolled back. The database is unchanged.", "Migrations applied: ", "Changed as declared: "],
    "src/lib/auth/login-message.ts": ["Sign-in did not finish", "This account is not approved"],
    "scripts/release/app.mjs": ["There is a live version to go back to.", "The settings are complete and the app builds.", "The new version is live and passed the smoke test.", "These Vercel settings are missing or wrong", "The previous version of the app is live."],
    "scripts/release/smoke.mjs": ["the session address does not refuse a stranger"],
    "scripts/release/lib.mjs": ["The database is behind the last release.", "This is an old run started again."],
    "scripts/release/result.mjs": ["Nothing was changed: the release stopped before the database and the app.", "The new version failed. The previous version of the app is live.", "The database was not changed."],
    ".github/workflows/release.yml": ["Only after restoring a backup"],
    ".github/workflows/backup.yml": ["Nightly backup"],
  })) {
    for (const message of messages) {
      assert.ok(read(file).includes(message), `${file} prints: ${message}`);
      assert.ok(runbook.includes(message), `the runbook quotes: ${message}`);
    }
  }
});

test("no guide has a delete command near the real backups, and the rehearsal copies elsewhere (#250)", () => {
  for (const name of readdirSync(new URL("../docs/", import.meta.url)).filter((file) => file.endsWith(".md"))) {
    for (const line of read(`docs/${name}`).split("\n")) {
      assert.equal(/\brm\b/.test(line) && line.includes("faylo-backups"), false, `${name}: ${line}`);
    }
  }
  const runbook = read("docs/rehearsal.md");
  const copies = runbook.split("\n").filter((line) => line.includes("pull.mjs"));
  assert.ok(copies.length > 0);
  for (const line of copies) assert.ok(line.includes("FAYLO_BACKUP_FOLDER=~/faylo-rehearsal-backups "), line);
  assert.ok(runbook.includes("rm -r ~/faylo-rehearsal ~/faylo-rehearsal-backups"));
  assert.doesNotMatch(runbook, /guide, step 13, point 5/);
});

test("the public log is read while signed in to GitHub (#250)", () => {
  assert.doesNotMatch(read("docs/rehearsal.md"), /(run of checkpoint 9|The log) in a private window/);
});

test("the runbook has all 33 checkpoints in order (#250)", () => {
  const found = [...read("docs/rehearsal.md").matchAll(/^### (\d+)\. /gm)].map((match) => Number(match[1]));
  assert.deepEqual(found, Array.from({ length: 33 }, (_, index) => index + 1));
  const tagged = read("docs/rehearsal.md").match(/^### \d+\. .+\. (?:Blocks|Can be accepted)\. \d+ min$/gm) ?? [];
  assert.equal(tagged.length, 33);
});
