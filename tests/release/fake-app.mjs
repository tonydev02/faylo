// A small web server that answers like Faylo's public pages, for whichever fake deployment is live (#248).
import { randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const PREVIOUS = "dpl_previous1";
export const NEXT = "dpl_next1";
export const TOKEN = "vcp_synthetic_token_248";

export async function startFakeApp(changes = {}) {
  const root = mkdtempSync(path.join(tmpdir(), "faylo-app-"));
  const statePath = path.join(root, "state.json");
  const state = () => JSON.parse(readFileSync(statePath, "utf8"));
  const server = createServer((request, response) => {
    const broken = state().broken === state().current;
    const nonce = broken ? "" : randomUUID();
    response.setHeader("Strict-Transport-Security", "max-age=63072000");
    response.setHeader("X-Frame-Options", "DENY");
    response.setHeader("Content-Security-Policy", nonce ? `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'` : "default-src 'self'");
    // What a production build says when a setting is missing (#255). React writes the apostrophe as &#x27;.
    const notice = state().unconfigured === state().current ? "<p>Sign-in isn&#x27;t available right now</p>" : "";
    if (request.url === "/login") return response.end(`<h1>Sign in to Faylo</h1>${notice}<script nonce="${nonce}"></script>`);
    if (request.url === "/") return response.writeHead(307, { Location: "/login?error=session" }).end();
    return response.writeHead(401, { "Content-Type": "application/json" }).end('{"error":"unauthorized"}');
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const settings = {
    NEXT_PUBLIC_SUPABASE_URL: "https://project.example.invalid", NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_synthetic",
    APP_URL: origin, SUPABASE_OWNER_USER_ID: "b2480000-0000-4000-8000-000000000001",
  };
  writeFileSync(statePath, JSON.stringify({ current: PREVIOUS, next: NEXT, broken: null, fail: [], message: "synthetic failure", calls: [], ...changes, settings: { ...settings, ...changes.settings } }));
  return {
    root, origin, state,
    env: {
      VERCEL_BIN: fileURLToPath(new URL("fake-vercel.mjs", import.meta.url)), FAKE_VERCEL_STATE: statePath, VERCEL_TOKEN: TOKEN,
      VERCEL_ORG_ID: "team_synthetic248", VERCEL_PROJECT_ID: "prj_synthetic248", RELEASE_APP_URL: origin,
      RELEASE_SUPABASE_URL: settings.NEXT_PUBLIC_SUPABASE_URL, RELEASE_FIRST: "false", RELEASE_RETRY_MS: "10",
    },
    close() {
      server.closeAllConnections();
      server.close();
      rmSync(root, { recursive: true, force: true });
    },
  };
}
