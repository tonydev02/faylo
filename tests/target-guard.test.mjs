import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { assessTestTarget, inspectTestTarget, resolvedProblem, targetProblem } from "./target-guard.mjs";

const LOOPBACK = "http://127.0.0.1:54321";
const synthetic = ["issue6-browser-1@local.test", "owner@LOCAL.test"];

function target(overrides = {}) {
  return {
    statusOk: true,
    projectId: "faylo",
    apiUrl: LOOPBACK,
    authUsers: { ok: true, emails: [] },
    ...overrides,
  };
}

test("refuses the live-like local project with a real Auth user", () => {
  const decision = assessTestTarget(target({
    authUsers: { ok: true, emails: ["owner@gmail.example", ...synthetic] },
  }));
  assert.equal(decision.allowed, false);
  assert.equal(decision.detectedProjectId, "faylo");
  assert.match(decision.reason, /non-synthetic/);
  assert.match(decision.expected, /@local\.test/);
});

test("refuses a live-like project whose only user has no email", () => {
  const decision = assessTestTarget(target({ authUsers: { ok: true, emails: [null] } }));
  assert.equal(decision.allowed, false);
});

test("allows a fresh CI stack with no Auth users", () => {
  const decision = assessTestTarget(target());
  assert.equal(decision.allowed, true);
});

test("allows a fresh CI stack whose Auth users are all synthetic", () => {
  const decision = assessTestTarget(target({ authUsers: { ok: true, emails: synthetic } }));
  assert.equal(decision.allowed, true);
});

test("allows the isolated faylo-test stack", () => {
  const decision = assessTestTarget(target({
    projectId: "faylo-test",
    apiUrl: "http://127.0.0.1:56321",
    authUsers: { ok: true, emails: synthetic },
  }));
  assert.equal(decision.allowed, true);
  assert.equal(decision.detectedProjectId, "faylo-test");
});

test("refuses when Supabase status failed", () => {
  const decision = assessTestTarget(target({ statusOk: false, apiUrl: undefined }));
  assert.equal(decision.allowed, false);
  assert.match(decision.reason, /status/i);
});

test("refuses when the project id could not be detected (wrong folder)", () => {
  const decision = assessTestTarget(target({ projectId: undefined }));
  assert.equal(decision.allowed, false);
  assert.match(decision.reason, /project id/i);
});

test("refuses a non-loopback API URL even when users look synthetic", () => {
  const decision = assessTestTarget(target({
    apiUrl: "https://example.supabase.co",
    authUsers: { ok: true, emails: synthetic },
  }));
  assert.equal(decision.allowed, false);
  assert.match(decision.reason, /loopback/);
});

test("refuses when the Auth user list could not be read", () => {
  const decision = assessTestTarget(target({ authUsers: { ok: false } }));
  assert.equal(decision.allowed, false);
  assert.match(decision.reason, /Auth users/);
});

test("refuses when the Auth user list is missing entirely", () => {
  const decision = assessTestTarget(target({ authUsers: undefined }));
  assert.equal(decision.allowed, false);
});

const HOSTED = { GITHUB_ACTIONS: "true", RUNNER_ENVIRONMENT: "github-hosted" };

function isolatedFolder(t, api = 56321) {
  const folder = mkdtempSync(path.join(tmpdir(), "faylo-target-guard-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  mkdirSync(path.join(folder, "supabase"));
  writeFileSync(path.join(folder, "supabase/config.toml"), `project_id = "faylo-test"\n\n[api]\nport = ${api}\nschemas = ["public"]\n\n[db]\nport = 56322\n`);
  return folder;
}

test("without a named stack only a machine that GitHub throws away is accepted", (t) => {
  const checkout = "/home/runner/work/faylo/faylo";
  assert.equal(targetProblem({ env: HOSTED, checkout }), null);
  for (const env of [{}, { CI: "true" }, { GITHUB_ACTIONS: "true" }, { ...HOSTED, RUNNER_ENVIRONMENT: "self-hosted" }, { ...HOSTED, ACT: "true" }]) assert.match(targetProblem({ env, checkout }), /is not set/);
  // The two variables alone, in a checkout on a PC.
  assert.match(targetProblem({ env: HOSTED, checkout: "/home/someone/projects/faylo" }), /this is not a GitHub machine/);
  assert.equal(targetProblem({ workdir: isolatedFolder(t), env: {} }), null);
  assert.match(targetProblem({ workdir: "/nonexistent-faylo", env: {} }), /config\.toml/);
});

test("a variable that would redirect the Supabase tool is refused", (t) => {
  const workdir = isolatedFolder(t);
  for (const name of ["SUPABASE_PROJECT_ID", "SUPABASE_WORKDIR", "SUPABASE_API_PORT", "SUPABASE_DB_PORT"]) assert.match(targetProblem({ workdir, env: { [name]: "x" } }), new RegExp(name));
});

test("a settings file that would redirect the Supabase tool is refused", (t) => {
  for (const name of [".env", ".env.local", "supabase/.env", "supabase/.env.development", "supabase/config.json"]) {
    const workdir = isolatedFolder(t);
    writeFileSync(path.join(workdir, name), "");
    assert.match(targetProblem({ workdir, env: {} }), /could point the Supabase tool at another stack/, name);
  }
});

test("the default container or a default port is refused although the folder looks right", (t) => {
  const workdir = isolatedFolder(t);
  const good = { workdir, env: {}, dbContainer: "supabase_db_faylo-test", apiUrl: "http://127.0.0.1:56321", dbUrl: "postgresql://postgres@127.0.0.1:56322/postgres" };
  assert.equal(resolvedProblem(good), null);
  for (const wrong of [{ dbContainer: "supabase_db_faylo" }, { apiUrl: "http://127.0.0.1:54321" }, { dbUrl: "postgresql://postgres@127.0.0.1:54322/postgres" }, { apiUrl: "http://127.0.0.1:56399" }]) {
    assert.ok(resolvedProblem({ ...good, ...wrong }), JSON.stringify(wrong));
  }
});

test("a stack that answers with a default port is not asked for its users", async (t) => {
  let asked = 0;
  const facts = await inspectTestTarget({
    workdir: isolatedFolder(t), env: {}, fetchImpl: async () => { asked += 1; return { ok: false }; },
    spawnImpl: () => ({ status: 0, stdout: 'API_URL="http://127.0.0.1:54321"\nSERVICE_ROLE_KEY="synthetic"\n' }),
  });
  assert.equal(asked, 0);
  assert.equal(assessTestTarget(facts).allowed, false);
});
