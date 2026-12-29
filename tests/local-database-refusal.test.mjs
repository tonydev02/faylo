import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import * as lib from "../scripts/backup/lib.mjs";
import * as guard from "./target-guard.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const LIVE = "supabase_db_faylo";
const MESSAGE = "This is the app's own local database, which can hold real data. Only a backup may use it. Nothing was changed. "
  + "For a test, use the test stack (docs/database.md). For the hosted database, follow docs/release.md or docs/backup-and-restore.md.";

// The stand-ins are the only programs the scripts can find, so not even a missing refusal reaches a real database.
function start(t, command, settings) {
  const folder = mkdtempSync(path.join(tmpdir(), "faylo-local-refusal-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const log = path.join(folder, "calls.log");
  for (const tool of ["docker", "age", "tar", "git", "npx", "supabase", "psql", "pg_dump", "pg_restore"]) {
    writeFileSync(path.join(folder, tool), `#!/bin/sh\nprintf '%s\\n' "${tool} [$PGHOST] $*" >> "${log}"\nexit 1\n`);
    chmodSync(path.join(folder, tool), 0o700);
  }
  writeFileSync(path.join(folder, "backup.tar.age"), "age-encryption.org/v1\nsynthetic");
  writeFileSync(path.join(folder, "recipient.txt"), `age1pq1${"q".repeat(1000)}\n`);
  // No GitHub variable is passed on, so the result is the same on a PC and in CI.
  const result = spawnSync(process.execPath, command(folder), { cwd: root, encoding: "utf8", env: { PATH: folder, HOME: folder, ...settings(folder) } });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr, calls: existsSync(log) ? readFileSync(log, "utf8") : "" };
}

const connection = (prefix, host) => ({ [`${prefix}_HOST`]: host, [`${prefix}_USER`]: "postgres", [`${prefix}_PASSWORD`]: "synthetic" });

// Each writing command, its settings, and the first program it starts when it is not refused.
const WRITING = [
  ["database.mjs check", "RELEASE_DB", "docker", () => () => ["scripts/release/database.mjs", "check"]],
  ["database.mjs apply", "RELEASE_DB", "docker", () => () => ["scripts/release/database.mjs", "apply"]],
  ["restore.mjs", "RESTORE_DB", "age", (host) => (folder) => ["scripts/backup/restore.mjs", "--backup", path.join(folder, "backup.tar.age"), "--identity", path.join(folder, "key.txt"), "--target", host]],
];

for (const [name, prefix, first, command] of WRITING) {
  test(`${name} refuses the app's own local database and starts no program (#264)`, (t) => {
    // The host is trimmed before it is used, so spaces around it must not help.
    for (const host of [LIVE, ` ${LIVE}\n`]) {
      const run = start(t, command(LIVE), () => connection(prefix, host));
      assert.equal(run.calls, "");
      assert.deepEqual([run.status, run.stdout, run.stderr], [1, "", `${MESSAGE}\n`]);
    }
  });

  // Also the lasting proof that the stand-ins record: an empty log is what a stand-in that cannot run leaves too.
  test(`${name} still accepts the test stack (#264)`, (t) => {
    const host = `${LIVE}-test`;
    const run = start(t, command(host), () => connection(prefix, host));
    assert.ok(run.calls.startsWith(`${first} [`), run.stderr);
    if (first === "docker") assert.ok(run.calls.startsWith(`docker [${host}] run `), run.calls);
    assert.equal(run.stderr.includes(MESSAGE), false);
  });
}

test("a backup of the app's own local database stays possible (#264)", (t) => {
  const run = start(t, () => ["scripts/backup/create.mjs"], (folder) => ({
    ...connection("BACKUP_DB", LIVE), BACKUP_RECIPIENT_FILE: path.join(folder, "recipient.txt"), BACKUP_OUTPUT_DIR: path.join(folder, "out"),
  }));
  assert.ok(run.calls.startsWith(`docker [${LIVE}] run `), run.stderr);
});

test("only a machine that GitHub throws away may write to a database of that name (#264)", () => {
  const hosted = { GITHUB_ACTIONS: "true", RUNNER_ENVIRONMENT: "github-hosted" };
  const checkout = "/home/runner/work/faylo/faylo";
  for (const prefix of ["RELEASE_DB", "RESTORE_DB", "SETUP_DB"]) {
    assert.equal(lib.localDatabaseProblem(prefix, LIVE, hosted, checkout), null, prefix);
    for (const [env, place] of [
      [{}, checkout],
      [{ RUNNER_ENVIRONMENT: "github-hosted" }, checkout],
      [{ GITHUB_ACTIONS: "true" }, checkout],
      [{ ...hosted, RUNNER_ENVIRONMENT: "self-hosted" }, checkout],
      [{ ...hosted, ACT: "true" }, checkout],
      [hosted, "/home/someone/projects/faylo"],
    ]) assert.equal(lib.localDatabaseProblem(prefix, LIVE, env, place), MESSAGE, `${prefix} ${JSON.stringify(env)} ${place}`);
    assert.equal(lib.localDatabaseProblem(prefix, `${LIVE}-test`, {}, "/home/someone/projects/faylo"), null, prefix);
  }
  assert.equal(lib.localDatabaseProblem("BACKUP_DB", LIVE, {}, "/home/someone/projects/faylo"), null);
});

test("the test commands hand the scripts only the variables that name the machine (#264)", () => {
  assert.deepEqual(guard.machineVariables({ GITHUB_ACTIONS: "true", RUNNER_ENVIRONMENT: "github-hosted", ACT: "true", GITHUB_RUN_ATTEMPT: "2", HOME: "/x" }),
    { GITHUB_ACTIONS: "true", RUNNER_ENVIRONMENT: "github-hosted", ACT: "true" });
  assert.deepEqual(guard.machineVariables({}), {});
});

test("every other spelling of the local database needs a checked certificate, which it does not have (#264)", () => {
  for (const host of ["Supabase_db_faylo", `${LIVE}.`, `${LIVE},${LIVE}-test`, `${LIVE}:5432`, `postgresql://postgres@${LIVE}/postgres`, "localhost", "127.0.0.1", "host.docker.internal", "db"]) {
    assert.equal(lib.usesTls(host), true, host);
  }
});

test("the refused name is the database of this repository's default stack (#264)", () => {
  const project = guard.parseProjectId(readFileSync(path.join(root, "supabase/config.toml"), "utf8"));
  assert.equal(`supabase_db_${project}`, LIVE);
});
