import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { requireDisposableTarget, resolveWorkdir } from "../target-guard.mjs";
import { APP_ORIGIN, AUTH_STATE_PATH, TEST_EMAIL, TEST_OWNER_ID, TEST_PASSWORD } from "./constants.mjs";
import {
  readOwnerAllowlist,
  readSnapshot,
  restoreSavedAllowlist,
  runWithAllowlistRestore,
  saveSnapshot,
  writeOwnerAllowlist,
} from "./owner-allowlist.mjs";

function requireLoopbackUrl(value) {
  const url = new URL(value);
  if (!["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) {
    throw new Error("Browser smoke setup is restricted to a loopback Supabase project.");
  }
  return url.origin;
}

async function readResponse(response, description) {
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    const message = body && typeof body.message === "string" ? body.message : `HTTP ${response.status}`;
    throw new Error(`${description}: ${message}`);
  }
  return body;
}

// Playwright runs the returned function as the teardown, and only when setup completed. A refused target
// throws here first, so no teardown (and no allowlist write) is ever registered for it.
export default async function globalSetup() {
  const workdir = resolveWorkdir();
  const target = await requireDisposableTarget({ workdir });
  process.env.FAYLO_DB_CONTAINER = target.dbContainer;
  const url = requireLoopbackUrl(process.env.LOCAL_SUPABASE_URL ?? "");
  if (new URL(url).origin !== new URL(target.apiUrl).origin) {
    throw new Error("Supabase target changed between the guard check and browser setup; refusing to write.");
  }
  if (await readSnapshot(target.projectId)) {
    console.warn(`Recovering the owner allowlist left by an interrupted run on ${target.projectId}.`);
    await restoreSavedAllowlist(workdir, target);
  }
  const before = readOwnerAllowlist(workdir);
  await saveSnapshot({
    version: 1,
    projectId: target.projectId,
    apiUrl: target.apiUrl,
    ownerUserId: before.ownerUserId,
    savedAt: new Date().toISOString(),
  });
  await runWithAllowlistRestore(
    () => provisionBrowserFixtures(url, workdir),
    () => restoreSavedAllowlist(workdir, target),
  );
  return async () => {
    await restoreSavedAllowlist(workdir);
  };
}

// Creates the synthetic Auth user, allowlists it, signs in, and writes the browser session state. Returns the session.
export async function provisionBrowserFixtures(url, workdir, { ownerId = TEST_OWNER_ID, email = TEST_EMAIL } = {}) {
  const publishableKey = process.env.LOCAL_SUPABASE_PUBLISHABLE_KEY ?? "";
  const serviceRoleKey = process.env.LOCAL_SUPABASE_SERVICE_ROLE_KEY ?? "";
  if (!publishableKey || !serviceRoleKey) throw new Error("Run `npm run test:browser` to provide local Supabase test keys.");

  const adminHeaders = {
    apikey: serviceRoleKey,
    Authorization: `Bearer ${serviceRoleKey}`,
    "Content-Type": "application/json",
  };
  const existingResponse = await fetch(`${url}/auth/v1/admin/users/${ownerId}`, { headers: adminHeaders });
  if (existingResponse.status === 404) {
    await readResponse(await fetch(`${url}/auth/v1/admin/users`, {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({ id: ownerId, email: email, password: TEST_PASSWORD, email_confirm: true }),
    }), "Could not create synthetic local Auth user");
  } else {
    await readResponse(existingResponse, "Could not inspect synthetic local Auth user");
    await readResponse(await fetch(`${url}/auth/v1/admin/users/${ownerId}`, {
      method: "PUT",
      headers: adminHeaders,
      body: JSON.stringify({ email: email, password: TEST_PASSWORD, email_confirm: true }),
    }), "Could not refresh synthetic local Auth user");
  }

  writeOwnerAllowlist(workdir, ownerId);

  const signIn = await readResponse(await fetch(`${url}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: { apikey: publishableKey, "Content-Type": "application/json" },
    body: JSON.stringify({ email: email, password: TEST_PASSWORD }),
  }), "Could not sign in synthetic local browser user");
  if (typeof signIn.access_token !== "string" || typeof signIn.refresh_token !== "string") {
    throw new Error("Local Supabase Auth returned an incomplete browser session.");
  }

  // @supabase/ssr stores the JSON Auth session as a base64url-encoded cookie named from the local project host.
  const cookieValue = `base64-${Buffer.from(JSON.stringify(signIn)).toString("base64url")}`;
  const storageState = {
    cookies: [{
      name: `sb-${new URL(url).hostname.split(".")[0]}-auth-token`,
      value: cookieValue,
      domain: new URL(APP_ORIGIN).hostname,
      path: "/",
      expires: Math.floor(Date.now() / 1000) + Number(signIn.expires_in ?? 3600),
      httpOnly: true,
      secure: APP_ORIGIN.startsWith("https:"),
      sameSite: "Lax",
    }],
    origins: [],
  };
  const statePath = path.resolve(process.cwd(), AUTH_STATE_PATH);
  await mkdir(path.dirname(statePath), { recursive: true });
  await writeFile(statePath, JSON.stringify(storageState));
  return signIn;
}
