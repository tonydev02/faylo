import assert from "node:assert/strict";
import test from "node:test";
import { loginNotice, setupLogLine } from "../src/lib/auth/login-message.ts";

const READY = { supabase: true, appUrl: true, owner: true };
const NEUTRAL = { alert: { title: "Sign-in isn't available right now" }, hint: null };
const SETTINGS_HINT = "Google sign-in is unavailable until the owner configures the Supabase URL, publishable key, and canonical app URL.";
const OWNER_HINT = "No valid owner ID is approved yet. Sign-in is denied until the owner configures the approved Supabase user UUID.";

function notice({ error = "", access = "unauthenticated", setup = {}, production = true } = {}) {
  return loginNotice({ requestedError: error, accessStatus: access, setup: { ...READY, ...setup }, production });
}

test("production shows one neutral message for every setup problem (#255)", () => {
  for (const setup of [{ supabase: false }, { appUrl: false }, { owner: false }, { supabase: false, appUrl: false, owner: false }]) {
    for (const error of ["", "configuration", "owner-not-configured", "oauth", "session"]) {
      assert.deepEqual(notice({ error, access: "misconfigured", setup }), NEUTRAL, `${JSON.stringify(setup)} ${error}`);
    }
  }
  for (const error of ["configuration", "owner-not-configured", "oauth"]) assert.deepEqual(notice({ error }), NEUTRAL, error);
});

test("production keeps the messages that say nothing about the setup (#255)", () => {
  for (const [error, title] of [
    ["callback", "Sign-in did not finish"],
    ["not-authorized", "This account is not approved"],
    ["auth-unavailable", "Authentication is temporarily unavailable"],
    ["session", "Sign in again"],
  ]) {
    for (const production of [true, false]) assert.equal(notice({ error, production }).alert?.title, title);
  }
  assert.equal(notice({ access: "forbidden" }).alert?.title, "This account is not approved");
  assert.equal(notice({ access: "unavailable" }).alert?.title, "Authentication is temporarily unavailable");
  assert.deepEqual(notice(), { alert: null, hint: null });
});

test("development keeps its hints word for word (#255)", () => {
  const configuration = {
    title: "Sign-in is not configured",
    message: "The owner must finish the private Supabase and application configuration before access is available.",
  };
  const settings = { kind: "settings", text: SETTINGS_HINT };
  const owner = { kind: "owner", text: OWNER_HINT };
  const dev = { production: false, access: "misconfigured" };
  assert.deepEqual(notice({ ...dev, setup: { supabase: false } }), { alert: configuration, hint: settings });
  assert.deepEqual(notice({ production: false, setup: { appUrl: false } }), { alert: null, hint: settings });
  assert.deepEqual(notice({ ...dev, setup: { owner: false } }), { alert: null, hint: owner });
  assert.deepEqual(notice({ ...dev, error: "configuration", setup: { owner: false } }), { alert: configuration, hint: owner });
  assert.deepEqual(notice({ ...dev, error: "owner-not-configured", setup: { owner: false } }).alert, {
    title: "Owner approval is required",
    message: "Your Google sign-in created an Auth user, but no Supabase user ID is approved yet. The owner must configure the approved ID before anyone can enter Faylo.",
  });
  assert.deepEqual(notice({ production: false, error: "oauth" }).alert, {
    title: "Google sign-in could not start",
    message: "Faylo could not create a secure Google sign-in request. Check the setup and try again.",
  });
});

test("the server log names the missing settings (#255)", () => {
  assert.equal(setupLogLine(READY), null);
  assert.equal(setupLogLine({ ...READY, owner: false }), "[auth] Sign-in is not available. Missing or not valid: SUPABASE_OWNER_USER_ID.");
  assert.equal(
    setupLogLine({ supabase: false, appUrl: false, owner: false }),
    "[auth] Sign-in is not available. Missing or not valid: NEXT_PUBLIC_SUPABASE_URL or NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, APP_URL, SUPABASE_OWNER_USER_ID.",
  );
});
