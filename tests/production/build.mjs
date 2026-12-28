// Checks the output of `npm run build` (#246). Run after a build: npm run test:production. No Supabase and no secrets.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { after, before, test } from "node:test";

const ORIGIN = "http://127.0.0.1:3117";
let server;

before(async () => {
  server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", "3117"], {
    env: {
      ...process.env,
      NODE_ENV: "production",
      FAYLO_BROWSER_TEST: "",
      NEXT_PUBLIC_SUPABASE_URL: "",
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "",
      SUPABASE_OWNER_USER_ID: "",
      APP_URL: "",
    },
    stdio: "ignore",
  });
  const deadline = Date.now() + 60_000;
  for (;;) {
    assert.equal(server.exitCode, null, "next start keeps running (is port 3117 free, and is there a build?)");
    const ready = await fetch(`${ORIGIN}/login`).then((response) => response.ok, () => false);
    if (ready) return;
    assert.ok(Date.now() < deadline, "next start answers within 60 seconds");
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
});

after(() => { server?.kill("SIGTERM"); });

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
