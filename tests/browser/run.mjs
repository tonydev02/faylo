import { randomUUID } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { requireDisposableTarget, resolveWorkdir } from "../target-guard.mjs";
import { APP_ORIGIN, PRODUCTION, PRODUCTION_SPECS } from "./constants.mjs";
import { prepareProductionApp } from "./production-app.mjs";
import { checkShardCoverage, filesForShard, listSpecNames } from "./shards.mjs";

// Set when the runner receives a stop signal while Playwright runs (#216).
let interrupted = false;

// How long a stopped Playwright may take to finish its own teardown before the runner kills it (#216).
// FAYLO_BROWSER_STOP_GRACE_MS exists for tests/browser-runner-interrupt.test.mjs only.
const STOP_GRACE_MS = Number(process.env.FAYLO_BROWSER_STOP_GRACE_MS) || 60_000;

// Kills Playwright and everything it started. Playwright gives its web server and its browser process groups of their
// own, so killing only Playwright's group would leave the dev server behind. Playwright is detached, so no group found
// here can be the runner's own.
function killPlaywrightTree(rootPid) {
  const listing = spawnSync("ps", ["-A", "-o", "pid=", "-o", "ppid=", "-o", "pgid="], { encoding: "utf8", timeout: 5_000 });
  const rows = (listing.stdout ?? "").trim().split("\n").map((line) => line.trim().split(/\s+/).map(Number));
  const tree = new Set([rootPid]);
  let previousSize = 0;
  while (tree.size > previousSize) {
    previousSize = tree.size;
    for (const [pid, parentPid] of rows) if (tree.has(parentPid)) tree.add(pid);
  }
  const groups = new Set([rootPid]);
  for (const [pid, , groupId] of rows) if (tree.has(pid)) groups.add(groupId);
  for (const groupId of groups) {
    try {
      process.kill(-groupId, "SIGKILL");
    } catch {
      // The group is already gone.
    }
  }
}

// Playwright stops its web server and runs its teardown only on SIGINT, so every stop signal the runner receives is
// passed on to Playwright as SIGINT. Playwright is started directly, not through npx, because npx does not forward it.
// It gets its own process group (detached): `timeout` signals the whole group, and that would otherwise hit Playwright
// with SIGTERM before the forwarded SIGINT, so Playwright would die without stopping its web server.
function runPlaywright(args, env) {
  return new Promise((resolve, reject) => {
    let killTimer;
    const stop = () => {
      if (interrupted) return;
      interrupted = true;
      child.kill("SIGINT");
      killTimer = setTimeout(() => {
        console.error(`Playwright did not stop within ${STOP_GRACE_MS} ms; killing it and its dev server.`);
        killPlaywrightTree(child.pid);
      }, STOP_GRACE_MS);
    };
    const signals = ["SIGINT", "SIGTERM", "SIGHUP"];
    for (const signal of signals) process.on(signal, stop);
    const release = () => {
      clearTimeout(killTimer);
      for (const signal of signals) process.off(signal, stop);
    };
    const child = spawn(process.execPath, ["node_modules/@playwright/test/cli.js", "test", ...args], {
      cwd: process.cwd(),
      env,
      detached: true,
      stdio: "inherit",
    });
    child.once("error", (error) => { release(); reject(error); });
    child.once("exit", (status) => { release(); resolve({ status: status ?? 1 }); });
  });
}

// FAYLO_BROWSER_SHARD selects one CI shard (1-6, see tests/browser/shards.mjs). Unset runs every spec file.
const shardSetting = process.env.FAYLO_BROWSER_SHARD;
const suppliedArguments = process.argv.slice(2);
if (PRODUCTION) {
  if (shardSetting) throw new Error("A production run has no shards; unset FAYLO_BROWSER_SHARD.");
  const specs = suppliedArguments.filter((argument) => argument.endsWith(".spec.mjs"));
  if (suppliedArguments.length > 0 && (specs.length === 0 || specs.some((name) => !PRODUCTION_SPECS.includes(name)))) {
    throw new Error(`A production run takes only these specs:\n- ${PRODUCTION_SPECS.join("\n- ")}`);
  }
}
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

const testRuns = suppliedArguments.length > 0
  ? [suppliedArguments]
  : PRODUCTION
    ? PRODUCTION_SPECS.map((name) => [name])
    : shardFiles.map((name) => [`tests/browser/${name}`]);
const productionApp = PRODUCTION ? await prepareProductionApp({ supabaseUrl: parsedUrl.origin, publishableKey }) : null;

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
    ...productionApp?.env,
  };
  const needsTransactionFailureProxy = testArguments.some((argument) => argument.endsWith("issue-40-transaction-error.spec.mjs")
    || argument.endsWith("issue-88-missing-jpy-conversion.spec.mjs")
    || argument.endsWith("issue-164-settings-failures.spec.mjs")
    || argument.endsWith("issue-165-settings-methods.spec.mjs")
    || argument.endsWith("issue-131-unavailable.spec.mjs")
    || argument.endsWith("issue-135-accounts-list.spec.mjs")
    || argument.endsWith("issue-193-failed-load.spec.mjs")
    || argument.endsWith("issue-195-failed-load.spec.mjs")
    || argument.endsWith("issue-195-loading.spec.mjs")
    || argument.endsWith("issue-228-polish.spec.mjs")
    || argument.endsWith("issue-279-daily-allowance.spec.mjs")
    || argument.endsWith("issue-282-later-expenses.spec.mjs")
    || argument.endsWith("issue-296-allowance-accounts.spec.mjs")
    || argument.endsWith("issue-206-settings-gaps.spec.mjs"));
  if (needsTransactionFailureProxy) env.FAYLO_BROWSER_PROXY_URL = "http://127.0.0.1:55321";
  else delete env.FAYLO_BROWSER_PROXY_URL;
  if (testArguments.some((argument) => argument.endsWith("issue-88-missing-jpy-conversion.spec.mjs"))) {
    env.FAYLO_BROWSER_MISSING_FILTER_ERROR = "1";
  } else {
    delete env.FAYLO_BROWSER_MISSING_FILTER_ERROR;
  }
  // The market strip spec (#272) answers the four price services itself (tests/browser/market-feeds.mjs).
  if (testArguments.some((argument) => argument.endsWith("issue-272-market-strip.spec.mjs"))) {
    env.FAYLO_BROWSER_MARKET_FILE = path.join(mkdtempSync(path.join(tmpdir(), "faylo-market-")), "scenario.json");
  } else {
    delete env.FAYLO_BROWSER_MARKET_FILE;
  }
  const result = await runPlaywright(testArguments, env);
  // Playwright clears test-results/ when the next file starts, so CI keeps a failed file's traces and screenshots
  // in a per-shard folder for the failure artifact (#154). Local runs do not copy anything.
  if (result.status !== 0 && process.env.CI && existsSync("test-results")) {
    const specName = path.basename(testArguments[0] ?? "all").replace(/\.spec\.mjs$/, "");
    const evidenceDir = path.join("browser-evidence", shardSetting ? `shard-${shardSetting}` : "all", specName);
    cpSync("test-results", evidenceDir, { recursive: true });
  }
  if (result.status !== 0) process.exitCode = result.status ?? 1;
  // A stopped run starts no further file and exits 130 (#216).
  if (interrupted) {
    process.exitCode = 130;
    break;
  }
}
await productionApp?.close();
