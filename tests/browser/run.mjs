import { randomUUID } from "node:crypto";
import { readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { requireDisposableTarget, resolveWorkdir } from "../target-guard.mjs";
import { APP_ORIGIN } from "./constants.mjs";

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: process.cwd(), encoding: "utf8", ...options });
  if (result.error) throw result.error;
  return result;
}

// Refuses to start anything unless the Supabase target is disposable (see tests/target-guard.mjs).
const { apiUrl, publishableKey, serviceRoleKey, dbContainer } = await requireDisposableTarget({ workdir: resolveWorkdir() });
if (!publishableKey || !serviceRoleKey) throw new Error("Supabase local status did not return the required test settings.");
const parsedUrl = new URL(apiUrl);

const suppliedArguments = process.argv.slice(2);
const testRuns = suppliedArguments.length > 0
  ? [suppliedArguments]
  : readdirSync(new URL(".", import.meta.url))
      .filter((name) => name.endsWith(".spec.mjs"))
      .sort()
      .map((name) => [`tests/browser/${name}`]);

// These specs point the app at the transaction failure proxy. NEXT_PUBLIC_SUPABASE_URL is inlined at build time,
// so they need their own production build; every other spec shares the normal one.
const PROXY_SPECS = ["issue-40-transaction-error.spec.mjs", "issue-88-missing-jpy-conversion.spec.mjs"];
const PROXY_SUPABASE_URL = "http://127.0.0.1:55321";
// FAYLO_BROWSER_DEV=1 keeps the older `next dev` server for local debugging and skips these builds.
const useDevServer = process.env.FAYLO_BROWSER_DEV === "1";
const builtDistDirs = new Set();

function buildAppOnce(distDir, env) {
  if (useDevServer || builtDistDirs.has(distDir)) return;
  builtDistDirs.add(distDir);
  const result = run("npx", ["next", "build"], { env, stdio: "inherit" });
  if (result.status !== 0) throw new Error(`Browser suite build failed for ${distDir}.`);
}

for (const testArguments of testRuns) {
  const testOwnerId = process.env.FAYLO_BROWSER_TEST_OWNER_ID ?? randomUUID();
  const testEmail = process.env.FAYLO_BROWSER_TEST_EMAIL ?? `issue6-browser-${testOwnerId}@local.test`;
  const env = {
    ...process.env,
    LOCAL_SUPABASE_URL: parsedUrl.origin,
    LOCAL_SUPABASE_PUBLISHABLE_KEY: publishableKey,
    LOCAL_SUPABASE_SERVICE_ROLE_KEY: serviceRoleKey,
    NEXT_PUBLIC_SUPABASE_URL: parsedUrl.origin,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: publishableKey,
    FAYLO_BROWSER_TEST_OWNER_ID: testOwnerId,
    FAYLO_BROWSER_TEST_EMAIL: testEmail,
    SUPABASE_OWNER_USER_ID: testOwnerId,
    APP_URL: APP_ORIGIN,
    // Specs that run psql in the database container must use the guarded project, never a default name.
    FAYLO_DB_CONTAINER: dbContainer,
    // Browser tests must not depend on live exchange rates: the Dashboard uses cached rates only.
    FAYLO_FX_PROVIDER_REFRESH: "disabled",
  };
  const needsTransactionFailureProxy = testArguments.some((argument) => PROXY_SPECS.some((spec) => argument.endsWith(spec)));
  if (needsTransactionFailureProxy) env.FAYLO_BROWSER_PROXY_URL = "http://127.0.0.1:55321";
  else delete env.FAYLO_BROWSER_PROXY_URL;
  if (testArguments.some((argument) => argument.endsWith("issue-88-missing-jpy-conversion.spec.mjs"))) {
    env.FAYLO_BROWSER_MISSING_FILTER_ERROR = "1";
  } else {
    delete env.FAYLO_BROWSER_MISSING_FILTER_ERROR;
  }

  // The production server runs from a build made with the same Supabase URL. The build deliberately gets no
  // per-spec owner id: it is read at runtime, so one build serves every spec file in its group.
  const distDir = needsTransactionFailureProxy ? ".next-browser-proxy" : ".next-browser";
  const appSupabaseUrl = needsTransactionFailureProxy ? PROXY_SUPABASE_URL : parsedUrl.origin;
  const buildEnv = {
    ...env,
    FAYLO_BROWSER_DIST_DIR: distDir,
    NEXT_PUBLIC_SUPABASE_URL: appSupabaseUrl,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: publishableKey,
    FAYLO_BROWSER_TEST: "1",
    SUPABASE_OWNER_USER_ID: "",
  };
  buildAppOnce(distDir, buildEnv);
  if (!useDevServer) env.FAYLO_BROWSER_DIST_DIR = distDir;

  const result = run("npx", ["playwright", "test", ...testArguments], { env, stdio: "inherit" });
  if (result.status !== 0) process.exitCode = result.status ?? 1;
}
