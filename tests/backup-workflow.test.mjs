import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
const names = (workflow) => [...workflow.matchAll(/^ {4}name: (.+)$/gm)].map((match) => match[1]);

test("the backup runs only on its schedule or by hand, never for a pull request (#247)", () => {
  const workflow = read(".github/workflows/backup.yml");
  const triggers = workflow.slice(workflow.indexOf("\non:"), workflow.indexOf("\npermissions:"));
  assert.deepEqual([...triggers.matchAll(/^ {2}(\w+):/gm)].map((match) => match[1]), ["schedule", "workflow_dispatch"]);
  assert.match(workflow, /^permissions:\n {2}contents: read$/m);
  assert.match(workflow, /^ {4}environment: backup$/m);
  assert.match(workflow, /^ {4}if: github\.repository == 'tonydev02\/faylo' && github\.ref == 'refs\/heads\/main' && vars\.BACKUP_ENABLED == 'true'$/m);
});

test("the backup job keeps secrets away from other code and publishes nothing (#247)", () => {
  const workflow = read(".github/workflows/backup.yml");
  const uses = [...workflow.matchAll(/uses: (\S+)/g)].map((match) => match[1]);
  assert.deepEqual(uses.map((name) => name.split("@")[0]), ["actions/checkout", "actions/setup-node"]);
  assert.doesNotMatch(workflow, /RECIPIENT/, "the public key comes from the committed file only");
  for (const name of uses) {
    assert.match(name, /@[0-9a-f]{40}$/);
    assert.ok(read(".github/workflows/checks.yml").includes(name), `${name} has the same pin as in checks.yml`);
  }
  assert.doesNotMatch(workflow, /npm |upload-artifact|FAYLO_SHOW_DETAILS|set -x|GITHUB_STEP_SUMMARY/);
  assert.doesNotMatch(workflow, /BACKUP_RECIPIENT_FILE|StrictHostKeyChecking=no/);
  assert.match(read("scripts/backup/store.mjs"), /StrictHostKeyChecking=yes/);
  for (const line of workflow.split("\n").filter((text) => /^\s+(- )?run:/.test(text))) assert.doesNotMatch(line, /\$\{\{/);
  for (const line of workflow.split("\n").filter((text) => text.includes("secrets."))) assert.match(line, /^ {10}BACKUP_[A-Z_]+: \$\{\{ secrets\.BACKUP_[A-Z_]+ \}\}$/);
  for (const file of ["lib", "machine", "create", "store", "restore", "pull"]) {
    for (const [, name] of read(`scripts/backup/${file}.mjs`).matchAll(/from "([^"]+)"/g)) assert.match(name, /^(node:|\.\/)/);
  }
});

test("the nine required checks keep their names (#247)", () => {
  assert.deepEqual(names(read(".github/workflows/checks.yml")), [
    "Test, lint, typecheck, and build", "Database tests (pgTAP and FX upgrade)",
    "Browser suite shard ${{ matrix.shard }} of 6", "PostgreSQL and RLS integration",
  ]);
  assert.deepEqual(names(read(".github/workflows/backup.yml")), ["Encrypted database backup"]);
});

test("no private key is in the repository (#247)", () => {
  const files = execFileSync("git", ["ls-files", "-z", "scripts", "tests", "docs", ".github", "supabase"], { cwd: root, encoding: "utf8" }).split("\0").filter(Boolean);
  for (const file of files.filter((name) => /\.(mjs|sql|sh|md|yml|toml)$/.test(name))) {
    assert.doesNotMatch(read(file), /AGE-SECRET-KEY-(PQ-)?1[0-9A-Z]{20}|-----BEGIN [A-Z ]*PRIVATE KEY-----\n[A-Za-z0-9+/]/, file);
  }
});
