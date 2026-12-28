// Checks the output of `npm run build` (#246). Run after a build: npm run test:production. No Supabase and no secrets.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { after, before, test } from "node:test";

const ORIGIN = "http://127.0.0.1:3117";
const children = [];
let bare;

// Starts the built app without any setting except the given ones, and keeps what it writes to the error log.
async function startServer(port, settings = {}) {
  const origin = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", String(port)], {
    env: {
      ...process.env,
      NODE_ENV: "production",
      FAYLO_BROWSER_TEST: "",
      NEXT_PUBLIC_SUPABASE_URL: "",
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "",
      SUPABASE_OWNER_USER_ID: "",
      APP_URL: "",
      ...settings,
    },
    stdio: ["ignore", "ignore", "pipe"],
  });
  children.push(child);
  let log = "";
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk) => { log += chunk; });
  const deadline = Date.now() + 60_000;
  for (;;) {
    assert.equal(child.exitCode, null, `next start keeps running (is port ${port} free, and is there a build?)`);
    const ready = await fetch(`${origin}/login`).then((response) => response.ok, () => false);
    if (ready) return { origin, log: () => log };
    assert.ok(Date.now() < deadline, "next start answers within 60 seconds");
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

before(async () => { bare = await startServer(3117); });

after(() => { for (const child of children) child.kill("SIGTERM"); });

test("the production policy has no eval, and every script carries the page's nonce", async () => {
  const response = await fetch(`${ORIGIN}/login`);
  const policy = response.headers.get("content-security-policy") ?? "";
  const nonce = /'nonce-([^']+)'/.exec(policy)?.[1];
  assert.ok(nonce, "the page has a nonce");
  assert.equal(policy.includes("unsafe-eval"), false);
  assert.ok(policy.includes(`script-src 'self' 'nonce-${nonce}' 'strict-dynamic';`), "the built policy allows scripts by nonce only");
  const scripts = (await response.text()).match(/<script\b[^>]*>/g) ?? [];
  assert.ok(scripts.length > 0, "the page has scripts");
  assert.deepEqual(scripts.filter((tag) => !tag.includes(`nonce="${nonce}"`)), []);
});

test("production pins HTTPS and hides the framework", async () => {
  const { headers } = await fetch(`${ORIGIN}/login`);
  assert.equal(headers.get("strict-transport-security"), "max-age=63072000");
  assert.equal(headers.get("x-frame-options"), "DENY");
  assert.equal(headers.get("x-powered-by"), null);
});

test("without configuration nobody gets in", async () => {
  const page = await fetch(`${ORIGIN}/`, { redirect: "manual" });
  assert.equal(page.status, 307);
  assert.match(page.headers.get("location") ?? "", /\/login\?error=configuration$/);
  const session = await fetch(`${ORIGIN}/api/auth/session`);
  assert.equal(session.status, 503);
  assert.deepEqual(await session.json(), { error: "auth_unavailable" });
});

test("the image optimiser is closed", async () => {
  const response = await fetch(`${ORIGIN}/_next/image?url=%2Ficons%2Ficon-192.png&w=640&q=75`);
  assert.equal(response.status, 404);
});

test("every page answer carries the policy, also at an address that looks like a file", async () => {
  for (const path of ["/nothing-246", "/nothing-246.png", "/accounts/nothing-246.svg", "/favicon.ico", "/_next/image?url=%2Ficons%2Ficon-192.png&w=640&q=75"]) {
    const response = await fetch(`${ORIGIN}${path}`, { redirect: "manual" });
    assert.match(response.headers.get("content-security-policy") ?? "", /'nonce-/, path);
  }
  for (const path of ["/icon.svg", "/apple-icon.png", "/icons/icon-192.png", "/icons/icon-512.png", "/icons/icon-maskable-512.png"]) {
    const response = await fetch(`${ORIGIN}${path}`);
    assert.equal(response.status, 200, path);
    assert.equal(response.headers.get("content-security-policy"), null, `${path} skips the proxy`);
  }
});

// The page may say one thing about a broken setup, and never what is missing (#255).
async function assertNeutralLogin({ origin }) {
  for (const path of ["/login", "/login?error=configuration", "/login?error=owner-not-configured", "/login?error=oauth"]) {
    const html = await (await fetch(`${origin}${path}`)).text();
    assert.equal(html.match(/role="alert"/g)?.length, 1, `${path} shows one message`);
    assert.match(html, /role="alert"[^>]*><p[^>]*>Sign-in isn(?:'|&#x27;|&#39;)t available right now<\/p><\/div>/, path);
    for (const hint of [
      "Supabase", "publishable", "UUID", "owner ID", "canonical app URL", "the owner configures", "The owner must",
      "Sign-in is not configured", "Owner approval is required", "Google sign-in could not start", "Check the setup",
    ]) assert.equal(html.includes(hint), false, `${path} does not say "${hint}"`);
  }
}

async function logged(server, text) {
  const deadline = Date.now() + 5_000;
  while (!server.log().includes(text) && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 100));
  assert.ok(server.log().includes(text), `the server log has "${text}"`);
}

test("without settings the login page shows only the neutral message; the log names the settings", async () => {
  await assertNeutralLogin(bare);
  await logged(bare, "Missing or not valid: NEXT_PUBLIC_SUPABASE_URL or NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, APP_URL, SUPABASE_OWNER_USER_ID.");
  const callback = await fetch(`${bare.origin}/auth/callback`, { redirect: "manual" });
  assert.equal(callback.status, 503);
  assert.deepEqual(await callback.json(), { error: "auth_unavailable" });
});

test("with only the owner id wrong, the page and the log keep it to themselves", async () => {
  const settings = {
    NEXT_PUBLIC_SUPABASE_URL: "https://synthetic-255.supabase.invalid",
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_synthetic255",
    APP_URL: "https://faylo-255.invalid",
    SUPABASE_OWNER_USER_ID: "wrong-owner-255",
  };
  const server = await startServer(3118, settings);
  await assertNeutralLogin(server);
  await logged(server, "Missing or not valid: SUPABASE_OWNER_USER_ID.");
  for (const value of Object.values(settings)) assert.equal(server.log().includes(value), false, "the log holds no value");
});
