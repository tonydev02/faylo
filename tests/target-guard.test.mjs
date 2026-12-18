import { test } from "node:test";
import assert from "node:assert/strict";
import { assessTestTarget } from "./target-guard.mjs";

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
