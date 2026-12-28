import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { APP_ORIGIN, TEST_EMAIL, TEST_PASSWORD } from "./constants.mjs";

function localSupabase() {
  const url = new URL(process.env.LOCAL_SUPABASE_URL ?? "");
  assert.ok(["127.0.0.1", "localhost"].includes(url.hostname), "browser fixtures use local Supabase only");
  return url;
}

// The app's session cookie for a synthetic user, from a sign-in of its own. Signing out with it never ends the shared session.
export async function sessionCookie({ email = TEST_EMAIL, password = TEST_PASSWORD } = {}) {
  const url = localSupabase();
  const response = await fetch(`${url.origin}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: { apikey: process.env.LOCAL_SUPABASE_PUBLISHABLE_KEY ?? "", "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const session = await response.json();
  assert.ok(response.ok && typeof session.access_token === "string", "the synthetic user can sign in");
  return {
    name: `sb-${url.hostname.split(".")[0]}-auth-token`,
    value: `base64-${Buffer.from(JSON.stringify(session)).toString("base64url")}`,
    domain: new URL(APP_ORIGIN).hostname,
    path: "/",
    expires: Math.floor(Date.now() / 1000) + Number(session.expires_in ?? 3600),
    httpOnly: true,
    secure: APP_ORIGIN.startsWith("https:"),
    sameSite: "Lax",
  };
}

export async function freshContext(browser, options = {}, user = {}) {
  return browser.newContext({ baseURL: APP_ORIGIN, ...options, storageState: { cookies: [await sessionCookie(user)], origins: [] } });
}

// Calls the local Auth admin API. The key stays in the header and is never printed.
export async function authAdmin(method, pathName, body) {
  const key = process.env.LOCAL_SUPABASE_SERVICE_ROLE_KEY ?? "";
  const response = await fetch(`${localSupabase().origin}/auth/v1/admin${pathName}`, {
    method,
    headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  assert.ok(response.ok, `Auth admin ${method} failed with ${response.status}`);
}

export function psql(sql) {
  const container = process.env.FAYLO_DB_CONTAINER;
  assert.ok(container, "FAYLO_DB_CONTAINER is set by the browser runner");
  const result = spawnSync("docker", ["exec", container, "psql", "-X", "-q", "-A", "-t", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-c", sql], { encoding: "utf8" });
  assert.equal(result.status, 0, `psql failed: ${result.stderr}`);
  return result.stdout.trim();
}

export async function waitForReact(locator) {
  await locator.evaluate(async (element) => {
    const attached = () => Object.keys(element).some((key) => key.startsWith("__reactProps"));
    for (let attempt = 0; attempt < 1200 && !attached(); attempt += 1) await new Promise((resolve) => setTimeout(resolve, 50));
    if (!attached()) throw new Error("the page did not hydrate");
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
}
