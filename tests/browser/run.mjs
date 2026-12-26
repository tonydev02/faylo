import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { cpSync, existsSync } from "node:fs";
import path from "node:path";
import { requireDisposableTarget, resolveWorkdir } from "../target-guard.mjs";
import { APP_ORIGIN } from "./constants.mjs";
import { checkShardCoverage, filesForShard, listSpecNames } from "./shards.mjs";

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { cwd: process.cwd(), encoding: "utf8", ...options });
  if (result.error) throw result.error;
  return result;
}

// FAYLO_BROWSER_SHARD selects one CI shard (1-6, see tests/browser/shards.mjs). Unset runs every spec file.
const shardSetting = process.env.FAYLO_BROWSER_SHARD;
const specNames = listSpecNames();
if (shardSetting) {
  const problems = checkShardCoverage(specNames);
  if (problems.length > 0) throw new Error(`Browser shard assignment is invalid:\n- ${problems.join("\n- ")}`);
}
const shardFiles = shardSetting ? filesForShard(shardSetting, { specNames }) : specNames;

// Refuses to start anything unless the Supabase target is disposable (see tests/target-guard.mjs).
const { apiUrl, publishableKey, serviceRoleKey, dbContainer } = await requireDisposableTarget({ workdir: resolveWorkdir() });
if (!publishableKey || !serviceRoleKey) throw new Error("Supabase local status did not return the required test settings.");
const parsedUrl = new URL(apiUrl);

const suppliedArguments = process.argv.slice(2);
const testRuns = suppliedArguments.length > 0
  ? [suppliedArguments]
  : shardFiles.map((name) => [`tests/browser/${name}`]);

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
  const needsTransactionFailureProxy = testArguments.some((argument) => argument.endsWith("issue-40-transaction-error.spec.mjs")
    || argument.endsWith("issue-88-missing-jpy-conversion.spec.mjs")
    || argument.endsWith("issue-164-settings-failures.spec.mjs")
    || argument.endsWith("issue-165-settings-methods.spec.mjs")
    || argument.endsWith("issue-131-unavailable.spec.mjs")
    || argument.endsWith("issue-135-accounts-list.spec.mjs")
    || argument.endsWith("issue-195-failed-load.spec.mjs")
    || argument.endsWith("issue-195-loading.spec.mjs"));
  if (needsTransactionFailureProxy) env.FAYLO_BROWSER_PROXY_URL = "http://127.0.0.1:55321";
  else delete env.FAYLO_BROWSER_PROXY_URL;
  if (testArguments.some((argument) => argument.endsWith("issue-88-missing-jpy-conversion.spec.mjs"))) {
    env.FAYLO_BROWSER_MISSING_FILTER_ERROR = "1";
  } else {
    delete env.FAYLO_BROWSER_MISSING_FILTER_ERROR;
  }
  const result = run("npx", ["playwright", "test", ...testArguments], { env, stdio: "inherit" });
  // Playwright clears test-results/ when the next file starts, so CI keeps a failed file's traces and screenshots
  // in a per-shard folder for the failure artifact (#154). Local runs do not copy anything.
  if (result.status !== 0 && process.env.CI && existsSync("test-results")) {
    const specName = path.basename(testArguments[0] ?? "all").replace(/\.spec\.mjs$/, "");
    const evidenceDir = path.join("browser-evidence", shardSetting ? `shard-${shardSetting}` : "all", specName);
    cpSync("test-results", evidenceDir, { recursive: true });
  }
  if (result.status !== 0) process.exitCode = result.status ?? 1;
}
