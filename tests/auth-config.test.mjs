import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";

// config.ts is a server-only module with bundler-style imports; these two lines let Node load it.
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "server-only") return { url: "data:text/javascript,", shortCircuit: true };
    return nextResolve(specifier === "./access-policy" ? "./access-policy.ts" : specifier, context);
  },
});
const { getAppOrigin, getAuthCookieOptions, getSupabaseEnvironment } = await import("../src/lib/auth/config.ts");

const KEY = "sb_publishable_synthetic253";
const NAMES = ["NODE_ENV", "NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "APP_URL", "FAYLO_BROWSER_TEST", "FAYLO_BROWSER_PRODUCTION"];

function withEnv(values, check) {
  const saved = NAMES.map((name) => [name, process.env[name]]);
  for (const name of NAMES) delete process.env[name];
  Object.assign(process.env, values);
  try {
    return check();
  } finally {
    for (const [name, value] of saved) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}

const read = (mode, address, key = KEY) => withEnv(
  { NODE_ENV: mode, NEXT_PUBLIC_SUPABASE_URL: address, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: key, APP_URL: address, FAYLO_BROWSER_TEST: "1", FAYLO_BROWSER_PRODUCTION: "1" },
  () => ({ supabase: getSupabaseEnvironment()?.url ?? null, app: getAppOrigin(), secure: getAuthCookieOptions().secure }),
);

test("a production build refuses plain http, also on this computer and also with the test settings (#253)", () => {
  for (const address of ["http://127.0.0.1:3120", "http://localhost:3120", "http://[::1]:3120", "http://faylo.invalid"]) {
    assert.deepEqual(read("production", address), { supabase: null, app: null, secure: true }, address);
  }
  assert.deepEqual(read("production", "https://127.0.0.1:3119"), { supabase: "https://127.0.0.1:3119", app: "https://127.0.0.1:3119", secure: true });
});

test("development accepts plain http on this computer only", () => {
  assert.deepEqual(read("development", "http://127.0.0.1:3115"), { supabase: "http://127.0.0.1:3115", app: "http://127.0.0.1:3115", secure: false });
  assert.deepEqual(read("development", "http://faylo.invalid"), { supabase: null, app: null, secure: false });
});

test("a key with full rights is never accepted", () => {
  const payload = Buffer.from(JSON.stringify({ role: "service_role" })).toString("base64url");
  for (const key of ["sb_secret_synthetic253", `x.${payload}.x`]) assert.equal(read("production", "https://127.0.0.1:3119", key).supabase, null);
});
