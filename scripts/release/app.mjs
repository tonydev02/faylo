// The app stage of a release (#248). It drives the Vercel CLI and prints none of that tool's own output.
// node scripts/release/app.mjs check    reads the live version and the settings, and builds once; nothing goes online
// node scripts/release/app.mjs deploy   builds, uploads, makes it live, tests it, and puts the previous version back on failure
// Settings: VERCEL_BIN, VERCEL_TOKEN, VERCEL_ORG_ID, VERCEL_PROJECT_ID, RELEASE_APP_URL, RELEASE_SUPABASE_URL, RELEASE_FIRST.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { BackupError, showDetails } from "../backup/lib.mjs";
import { pause, refuseRerun, runStage, say, setOutput } from "./lib.mjs";
import { smokeTest } from "./smoke.mjs";

const { values, positionals } = parseArgs({ allowPositionals: true, options: { root: { type: "string" } } });
const root = path.resolve(values.root ?? path.join(path.dirname(fileURLToPath(import.meta.url)), "../.."));
const env = process.env;

function vercel(...args) {
  const given = { ...env, NO_COLOR: "1", VERCEL_TELEMETRY_DISABLED: "1" };
  // `build` runs the app's npm packages. It needs only what `pull` has written, so they see no token and cannot write GitHub's files.
  if (args[0] === "build") for (const name of ["VERCEL_TOKEN", "VERCEL_ORG_ID", "VERCEL_PROJECT_ID", "GITHUB_ENV", "GITHUB_OUTPUT", "GITHUB_PATH", "GITHUB_STEP_SUMMARY"]) delete given[name];
  const result = spawnSync(env.VERCEL_BIN, args, {
    cwd: root, encoding: "utf8", timeout: 10 * 60 * 1000, maxBuffer: 64 * 1024 * 1024, env: given,
  });
  if (result.error?.code === "ENOENT") throw new BackupError("The Vercel tool is not installed.");
  if (result.error || result.status !== 0) {
    showDetails(result.stderr ?? "");
    if (/token (?:provided )?is not valid|invalid token|not authorized|token[^\n]*expired/i.test(result.stderr ?? "")) throw new BackupError("Vercel refused the token. It may have expired: make a new one (docs/release.md).");
    return null;
  }
  return result.stdout ?? "";
}

function deploymentId(text) {
  try {
    const value = JSON.parse(text);
    const id = value.id ?? value.deployment?.id;
    return /^dpl_\w+$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

const liveDeployment = () => deploymentId(vercel("inspect", new URL(env.RELEASE_APP_URL).host, "--json"));

function readPrevious() {
  const previous = liveDeployment();
  if (!previous && env.RELEASE_FIRST !== "true") throw new BackupError("The live version could not be read, so there would be no way back.");
  return previous;
}

function checkSettings() {
  const text = readFileSync(path.join(root, ".vercel/.env.production.local"), "utf8");
  const settings = Object.fromEntries([...text.matchAll(/^([A-Z_]+)=(?:"(.*)"|(.*))$/gm)].map(([, name, quoted, bare]) => [name, (quoted ?? bare).trim()]));
  const same = (left, right) => Boolean(left) && left.replace(/\/$/, "") === right?.trim().replace(/\/$/, "");
  const wrong = Object.entries({
    NEXT_PUBLIC_SUPABASE_URL: (value) => same(value, env.RELEASE_SUPABASE_URL),
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: (value) => value?.startsWith("sb_publishable_"),
    APP_URL: (value) => same(value, env.RELEASE_APP_URL),
    SUPABASE_OWNER_USER_ID: (value) => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value ?? ""),
  }).filter(([name, valid]) => !valid(settings[name])).map(([name]) => name);
  if (wrong.length > 0) throw new BackupError(`These Vercel settings are missing or wrong: ${wrong.join(", ")}. Set them for Production with the type Config; a Secret cannot be read by the build.`);
}

function build() {
  if (vercel("pull", "--yes", "--environment=production") === null) throw new BackupError("The settings could not be read from Vercel.");
  checkSettings();
  if (vercel("build", "--prod") === null || !existsSync(path.join(root, ".vercel/output/config.json"))) throw new BackupError("The app could not be built.");
}

async function waitUntilLive(id) {
  for (let attempt = 1; attempt <= 12; attempt += 1) {
    if (liveDeployment() === id) return;
    await pause();
  }
  throw new BackupError("The new version did not become live.");
}

// Returns what is live afterwards: "previous", "none" (there was no earlier version) or "unknown".
async function putBack(previous) {
  if (!previous) {
    say("There is no earlier version to go back to.");
    return "none";
  }
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      if (liveDeployment() !== previous) vercel("rollback", previous, "--yes", "--timeout", "3m");
      if (liveDeployment() === previous) {
        say("The previous version of the app is live.");
        return "previous";
      }
    } catch { /* tried again */ }
    await pause();
  }
  say("The app could not be put back. Do it by hand: Vercel, the project, Instant Rollback.");
  return "unknown";
}

await runStage(positionals[0] === "deploy" ? "App" : "App pre-checks", async () => {
  if (!["check", "deploy"].includes(positionals[0])) throw new BackupError("Usage: node scripts/release/app.mjs check|deploy");
  refuseRerun();
  const missing = ["VERCEL_BIN", "VERCEL_TOKEN", "VERCEL_ORG_ID", "VERCEL_PROJECT_ID", "RELEASE_APP_URL", "RELEASE_SUPABASE_URL"].filter((name) => !env[name]?.trim());
  if (missing.length > 0) throw new BackupError(`Missing settings: ${missing.join(", ")}.`);
  if (!/^(https:\/\/[^/]+|http:\/\/127\.0\.0\.1:\d+)$/.test(env.RELEASE_APP_URL)) throw new BackupError("RELEASE_APP_URL must be the app's address without a path.");

  if (positionals[0] === "check") {
    say(readPrevious() ? "There is a live version to go back to." : "First release: no earlier version to go back to.");
    build();
    say("The settings are complete and the app builds.");
    return;
  }
  let state = "previous";
  try {
    const previous = readPrevious();
    if (!previous) state = "none";
    build();
    state = "unknown";
    try {
      // Two steps: also after a return, when Vercel no longer switches to a new version by itself.
      const id = deploymentId(vercel("deploy", "--prebuilt", "--prod", "--skip-domain", "--json", "--yes"));
      if (!id) throw new BackupError("The new version could not be uploaded.");
      if (liveDeployment() !== id && vercel("promote", id, "--yes", "--timeout", "3m") === null) throw new BackupError("The new version could not be made live.");
      await waitUntilLive(id);
      await smokeTest(env.RELEASE_APP_URL);
      state = "new";
      say("The new version is live and passed the smoke test.");
    } catch (error) {
      state = await putBack(previous);
      throw error;
    }
  } finally {
    setOutput("state", state);
  }
});
