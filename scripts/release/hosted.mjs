// Checks the hosted project's settings from outside, as a stranger would (#248). It needs only the public address and key,
// so no account token is stored for it. Redirect addresses cannot be read this way: the setup guide checks them by hand.
// Settings: RELEASE_SUPABASE_URL, RELEASE_SUPABASE_PUBLISHABLE_KEY.
import { pathToFileURL } from "node:url";
import { BackupError } from "../backup/lib.mjs";
import { pause, runStage, say } from "./lib.mjs";

async function ask({ url, key }, address, headers, fetchImpl) {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const response = await fetchImpl(`${url}${address}`, { headers: { apikey: key, ...headers }, redirect: "manual", signal: AbortSignal.timeout(20_000) });
      if (response.status < 500) return { status: response.status, body: await response.json().catch(() => null) };
    } catch { /* tried again below */ }
    if (attempt < 3) await pause();
  }
  throw new BackupError("The Supabase project did not answer. It may be paused: open the Supabase dashboard.");
}

export async function checkSignUps(target, fetchImpl = fetch) {
  const { status, body } = await ask(target, "/auth/v1/settings", {}, fetchImpl);
  if (status !== 200) throw new BackupError("The sign-in settings could not be read. Check the publishable key.");
  if (body?.disable_signup !== true) throw new BackupError("Sign-ups are open. Switch them off in Supabase, Authentication.");
  if (body.external?.anonymous_users === true) throw new BackupError("Anonymous sign-ins are on. Switch them off in Supabase, Authentication.");
  if (body.external?.google !== true) throw new BackupError("Google sign-in is off. Switch it on in Supabase, Authentication.");
  if (body.saml_enabled === true || Object.entries(body.external).some(([name, on]) => on === true && name !== "google")) {
    throw new BackupError("Other ways to sign in than Google are on, for example Email. Switch them off in Supabase, Authentication, providers.");
  }
  if (body.external.email !== false || body.external.phone !== false) throw new BackupError("The list of ways to sign in could not be read. Check in Supabase, Authentication, providers, that only Google is on, and report this.");
}

export async function checkExposedSchemas(target, fetchImpl = fetch) {
  const { status, body } = await ask(target, "/rest/v1/accounts?select=id&limit=1", { "Accept-Profile": "private" }, fetchImpl);
  if (status === 406 && body?.code === "PGRST106") {
    const list = [body.message, body.hint].map((text) => /(?:one of the following|schemas are exposed): (.+)$/.exec(text ?? "")?.[1]).find(Boolean);
    if (list?.trim() === "public") return;
    if (!list) throw new BackupError("The list of exposed schemas could not be read. Check it by hand in Supabase, Data API.");
  }
  throw new BackupError("The data API exposes more than the public schema. Correct it in Supabase, Data API.");
}

export async function checkStrangerRefused(target, fetchImpl = fetch) {
  const { status, body } = await ask(target, "/rest/v1/accounts?select=id&limit=1", {}, fetchImpl);
  if ([401, 403].includes(status) && body?.code === "42501") return;
  if (status === 401) throw new BackupError("The project refused the publishable key.");
  throw new BackupError("The data API did not refuse a stranger. Do not go on.");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await runStage("Hosted settings", async () => {
    const target = { url: process.env.RELEASE_SUPABASE_URL?.trim().replace(/\/$/, "") ?? "", key: process.env.RELEASE_SUPABASE_PUBLISHABLE_KEY?.trim() ?? "" };
    if (!/^https:\/\/[^/]+$/.test(target.url) || !target.key) throw new BackupError("Missing settings: RELEASE_SUPABASE_URL, RELEASE_SUPABASE_PUBLISHABLE_KEY.");
    await checkSignUps(target);
    await checkExposedSchemas(target);
    await checkStrangerRefused(target);
    say("Sign-ups are off, Email and Phone are off, only the public schema is exposed, a stranger is refused.");
  });
}
