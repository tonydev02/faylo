import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
const workflow = read(".github/workflows/release.yml");
const jobs = Object.fromEntries(workflow.slice(workflow.indexOf("\njobs:\n") + 7).split(/^(?= {2}[a-z-]+:$)/m).map((text) => [/^ {2}([a-z-]+):/.exec(text)[1], text]));

test("a release starts by hand only, and waits for a running backup (#248)", () => {
  const triggers = workflow.slice(workflow.indexOf("\non:"), workflow.indexOf("\npermissions:"));
  assert.deepEqual([...triggers.matchAll(/^ {2}(\w+):/gm)].map((match) => match[1]), ["workflow_dispatch"]);
  assert.match(triggers, /dry_run:[\s\S]*type: boolean\n\s+default: true/);
  const concurrency = (text) => /^concurrency:\n(?: .*\n)+/m.exec(text)[0].split("\n").filter((line) => !line.includes("#")).join("\n");
  assert.equal(concurrency(workflow), concurrency(read(".github/workflows/backup.yml")));
  assert.match(workflow, /cancel-in-progress: false/);
});

test("merging deploys nothing (#248)", () => {
  assert.equal(JSON.parse(read("vercel.json")).git.deploymentEnabled, false);
  for (const file of readdirSync(new URL("../.github/workflows/", import.meta.url)).filter((name) => name !== "release.yml")) {
    assert.doesNotMatch(read(`.github/workflows/${file}`), /vercel|scripts\/release|environment: production/i, file);
  }
});

test("the jobs run in the agreed order (#248)", () => {
  const needs = Object.fromEntries(Object.entries(jobs).map(([name, text]) => [name, /^ {4}needs: (.+)$/m.exec(text)?.[1] ?? null]));
  assert.deepEqual(needs, {
    note: null, backup: "note", "pre-checks": "[note, backup]", "app-check": "[note, backup]", database: "[note, pre-checks, app-check]", app: "[note, database]",
    result: "[note, backup, pre-checks, app-check, database, app]",
  });
  assert.match(jobs.backup, /^ {4}if: needs\.note\.outputs\.proceed == 'true'$/m);
  assert.match(jobs.result, /^ {4}if: always\(\) && needs\.note\.outputs\.proceed == 'true'$/m);
  for (const name of ["pre-checks", "app-check", "database", "app"]) assert.doesNotMatch(jobs[name], /^ {4}if:/m, name);
  assert.doesNotMatch(workflow, /continue-on-error/);
});

test("each secret reaches only the step that needs it (#248)", () => {
  const environments = Object.fromEntries(Object.entries(jobs).map(([name, text]) => [name, /^ {4}environment: (.+)$/m.exec(text)?.[1] ?? null]));
  assert.deepEqual(environments, { note: null, backup: "backup", "pre-checks": "production", "app-check": "production", database: "production", app: "production", result: null });
  for (const line of workflow.split("\n").filter((text) => text.includes("secrets."))) assert.match(line, /^ {10}([A-Z_]+): \$\{\{ secrets\.\1 \}\}$/);
  for (const line of workflow.split("\n").filter((text) => /^\s+(- )?run:/.test(text))) assert.doesNotMatch(line, /\$\{\{/);
  for (const name of ["pre-checks", "database"]) assert.doesNotMatch(jobs[name], /npm |npx |VERCEL_/, `${name} runs no npm package`);
  for (const name of ["app-check", "app"]) assert.doesNotMatch(jobs[name], /RELEASE_DB_|BACKUP_/, `${name} never sees the database password`);
  assert.doesNotMatch(workflow, /upload-artifact|FAYLO_SHOW_DETAILS|set -x|--root|RELEASE_RETRY_MS/);
});

test("the workflow has read rights, and only the last job may make a tag (#248)", () => {
  assert.match(workflow, /^permissions:\n {2}contents: read$/m);
  assert.deepEqual([...workflow.matchAll(/^.*: write$/gm)].map((match) => match[0].trim()), ["contents: write"]);
  assert.match(jobs.result, /^ {6}contents: write$/m);
  const checks = read(".github/workflows/checks.yml");
  for (const [, name] of workflow.matchAll(/uses: (\S+)/g)) {
    assert.match(name, /@[0-9a-f]{40}$/);
    assert.ok(checks.includes(name), `${name} has the same pin as in checks.yml`);
  }
  assert.equal(workflow.match(/uses: actions\/checkout@/g).length, workflow.match(/persist-credentials: false/g).length);
});

test("the release makes the same backup as the nightly job (#248)", () => {
  const steps = (text) => text.slice(text.indexOf("    steps:\n")).split("\n").filter((line) => !line.includes("BACKUP_ACCEPT_SMALLER") && !line.trim().startsWith("#")).join("\n").trim();
  assert.equal(steps(jobs.backup), steps(read(".github/workflows/backup.yml")));
});

test("the Vercel tool is pinned, and the release scripts use no package (#248)", () => {
  const { dependencies } = JSON.parse(read("scripts/release/vercel-cli/package.json"));
  const lock = JSON.parse(read("scripts/release/vercel-cli/package-lock.json"));
  assert.match(dependencies.vercel, /^\d+\.\d+\.\d+$/);
  assert.equal(lock.packages["node_modules/vercel"].version, dependencies.vercel);
  assert.deepEqual(Object.entries(lock.packages).filter(([name, item]) => name && !item.link && !item.integrity).map(([name]) => name), []);
  for (const file of readdirSync(new URL("../scripts/release/", import.meta.url)).filter((name) => name.endsWith(".mjs"))) {
    for (const [, name] of read(`scripts/release/${file}`).matchAll(/from "([^"]+)"/g)) assert.match(name, /^(node:|\.\/|\.\.\/backup\/)/, file);
  }
});

test("a step that never started has changed nothing (#248)", () => {
  assert.ok(jobs.database.includes("      changed: ${{ steps.apply.outcome == 'skipped' && 'no' || steps.apply.outputs.changed }}\n"));
  assert.ok(jobs.app.includes("      state: ${{ steps.deploy.outcome == 'skipped' && (needs.note.outputs.first == 'true' && 'none' || 'previous') || steps.deploy.outputs.state }}\n"));
});

test("after a restore the owner can allow an older database (#248)", () => {
  assert.match(workflow, /database_restored:\n {8}description: .+\n {8}type: boolean\n {8}default: false\n/);
  for (const name of ["pre-checks", "database"]) assert.match(jobs[name], /^ {10}RELEASE_DATABASE_RESTORED: \$\{\{ inputs\.database_restored \}\}$/m, name);
});
