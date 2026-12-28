import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");

test("the data API exposes only the public schema (#246)", () => {
  const schemas = /^schemas = (\[.*\])$/m.exec(read("supabase/config.toml"));
  assert.ok(schemas, "supabase/config.toml lists the exposed schemas");
  assert.deepEqual(JSON.parse(schemas[1]), ["public"]);
});

test("every CI action is pinned to a commit, with its version beside it (#246)", () => {
  const uses = read(".github/workflows/checks.yml").split("\n").filter((line) => /^\s*(?:- )?uses:/.test(line));
  assert.equal(uses.length, 14);
  assert.deepEqual(uses.filter((line) => !/uses: [\w./-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/.test(line)), []);
});

test("CI keeps the check names that main requires, a read-only token and no secrets (#246)", () => {
  const workflow = read(".github/workflows/checks.yml");
  for (const name of ["Test, lint, typecheck, and build", "Database tests (pgTAP and FX upgrade)", "Browser suite shard ${{ matrix.shard }} of 6", "PostgreSQL and RLS integration"]) {
    assert.ok(workflow.includes(`    name: ${name}\n`), name);
  }
  assert.ok(workflow.includes("permissions:\n  contents: read\n"));
  assert.equal(/pull_request_target|secrets\./.test(workflow), false);
});

test("the production browser run is part of a check that main requires (#253)", () => {
  const workflow = read(".github/workflows/checks.yml");
  const job = workflow.slice(workflow.indexOf("\n  database:\n"), workflow.indexOf("\n  browser:\n"));
  assert.ok(job.includes("    name: Database tests (pgTAP and FX upgrade)\n"));
  assert.ok(job.includes("        run: npm run test:browser:production\n"));
  assert.ok(job.indexOf("npm run test:browser:production") > job.indexOf("npm run test:db\n"), "it runs after the database tests");
  assert.equal(/continue-on-error/.test(workflow), false);
});
