// `npm run review:capture`: builds the synthetic review scenario on the isolated faylo-test stack and writes
// paired Dashboard and mockup captures to a gitignored folder. The target guard (tests/target-guard.mjs) runs
// first and must accept the isolated project. The default `faylo` project is never read or written here.
import { spawn, spawnSync } from "node:child_process";
import { openSync, existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "@playwright/test";
import { APP_ORIGIN, AUTH_STATE_PATH } from "../browser/constants.mjs";
import { provisionBrowserFixtures } from "../browser/global-setup.mjs";
import { ISOLATED_PROJECT_ID, ISOLATED_WORKDIR_NAME } from "../isolated-stack.mjs";
import { requireDisposableTarget } from "../target-guard.mjs";
import { buildReviewScenario, tokyoDateParts } from "./scenario.mjs";
import { seedReviewScenario } from "./seed.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const workdir = path.join(repoRoot, ISOLATED_WORKDIR_NAME);
const captureDir = path.join(repoRoot, "artifacts", "review-captures");
const APP_PORT = 3115;
// Fixed synthetic owner so repeated runs use the same Auth identity. The email stays in @local.test.
const REVIEW_OWNER_ID = "d5555555-5555-4555-8555-555555555555";
const REVIEW_EMAIL = "review-scenario@local.test";
const VIEWPORTS = [
  { width: 1440, height: 900, label: "1440x900", mobile: false },
  { width: 390, height: 844, label: "390x844", mobile: true },
];

function fail(message) {
  throw new Error(message);
}

// Rebuilds only the faylo-test database through the documented reset script (its workdir is the isolated one).
function resetIsolatedStack() {
  const result = spawnSync("npm", ["run", "test:stack:reset"], { cwd: repoRoot, stdio: "inherit" });
  if (result.status !== 0) fail(`Isolated stack reset failed (exit ${result.status}); nothing was captured.`);
}

async function assertPortFree(port) {
  try {
    await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(1500) });
  } catch {
    return;
  }
  fail(`Port ${port} already answers. Stop that server first; this command never kills a server it did not start.`);
}

async function waitForApp(timeoutMs = 150_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${APP_ORIGIN}/login`, { signal: AbortSignal.timeout(5000) });
      if (response.status === 200) return;
    } catch {
      // Not listening yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  fail(`The app did not answer on ${APP_ORIGIN}/login within ${timeoutMs / 1000}s; see ${path.join(captureDir, "next-dev.log")}.`);
}

// Starts `next dev` on the isolated stack in its own process group, so the whole tree can be stopped.
function startApp(apiUrl, publishableKey) {
  const logFd = openSync(path.join(captureDir, "next-dev.log"), "w");
  return spawn("npm", ["run", "dev", "--", "--hostname", "127.0.0.1", "--port", String(APP_PORT)], {
    cwd: repoRoot,
    detached: true,
    stdio: ["ignore", logFd, logFd],
    env: {
      ...process.env,
      NEXT_PUBLIC_SUPABASE_URL: apiUrl,
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: publishableKey,
      SUPABASE_OWNER_USER_ID: REVIEW_OWNER_ID,
      APP_URL: APP_ORIGIN,
      FAYLO_BROWSER_TEST: "1",
      // Captures use the seeded synthetic rates only and never call the live provider.
      FAYLO_FX_PROVIDER_REFRESH: "disabled",
    },
  });
}

// Terminates the app's process group (npm, next and workers). Only the group this run started.
async function stopApp(child) {
  if (!child || child.exitCode !== null) return;
  try {
    process.kill(-child.pid, "SIGTERM");
  } catch {
    return;
  }
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    try {
      process.kill(-child.pid, 0);
    } catch {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  try {
    process.kill(-child.pid, "SIGKILL");
  } catch {
    // Already gone.
  }
}

// hidden: the per-device amount preference is set, so the captures show the hidden state.
async function captureDashboard(browser, view, storageState, { hidden = false } = {}) {
  const context = await browser.newContext({
    viewport: { width: view.width, height: view.height },
    deviceScaleFactor: 1,
    isMobile: view.mobile,
    hasTouch: view.mobile,
    storageState,
  });
  try {
    if (hidden) await context.addCookies([{ name: "faylo_hide_amounts", value: "1", url: APP_ORIGIN }]);
    const page = await context.newPage();
    await page.goto(`${APP_ORIGIN}/`, { waitUntil: "load" });
    await page.getByRole("heading", { name: "Dashboard", exact: true }).waitFor();
    await page.getByRole("region", { name: "Estimated net worth" }).waitFor();
    await page.getByRole("region", { name: "Monthly summary" }).waitFor();
    await page.getByRole("region", { name: "Spending by category" }).waitFor();
    // The Next.js dev badge is development tooling, not product UI; hide it so the captures show the Dashboard.
    await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
    await page.evaluate(() => window.scrollTo(0, 0));
    const name = `app-dashboard${hidden ? "-hidden" : ""}-${view.label}`;
    await page.screenshot({ path: path.join(captureDir, `${name}-viewport.png`) });
    await page.screenshot({ fullPage: true, path: path.join(captureDir, `${name}-full.png`) });
    // The visible Dashboard text, kept beside the PNGs so figures can be compared between runs.
    const figures = await page.locator("main").innerText();
    await writeFile(path.join(captureDir, `${name}-figures.txt`), `${figures}\n`);
  } finally {
    await context.close();
  }
}

async function captureMockup(browser, view, mockupUrl) {
  const context = await browser.newContext({
    viewport: { width: view.width, height: view.height },
    deviceScaleFactor: 1,
    isMobile: view.mobile,
    hasTouch: view.mobile,
  });
  try {
    const page = await context.newPage();
    await page.goto(mockupUrl, { waitUntil: "load" });
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.screenshot({ path: path.join(captureDir, `mockup-${view.label}-viewport.png`) });
    await page.screenshot({ fullPage: true, path: path.join(captureDir, `mockup-${view.label}-full.png`) });
  } finally {
    await context.close();
  }
}

// The mockup is read in place through a file URL. It is never copied into the repository.
function resolveMockupUrl() {
  const mockupPath = process.env.FAYLO_MOCKUP_PATH;
  if (!mockupPath) {
    process.stderr.write("WARNING: FAYLO_MOCKUP_PATH is not set; mockup captures are skipped.\n");
    return null;
  }
  if (!existsSync(mockupPath)) {
    process.stderr.write(`WARNING: FAYLO_MOCKUP_PATH does not exist (${mockupPath}); mockup captures are skipped.\n`);
    return null;
  }
  return pathToFileURL(path.resolve(mockupPath)).href;
}

async function main() {
  process.chdir(repoRoot); // Auth state and Playwright paths are relative to the repository root.

  // 1. Target guard first, on the isolated workdir. It must report the isolated project.
  const first = await requireDisposableTarget({ workdir });
  if (first.projectId !== ISOLATED_PROJECT_ID) fail(`Refusing: expected project ${ISOLATED_PROJECT_ID}, detected ${first.projectId}.`);

  // 2. Reset the isolated database, then run the guard again on the fresh target before any write.
  resetIsolatedStack();
  const target = await requireDisposableTarget({ workdir });
  if (target.projectId !== ISOLATED_PROJECT_ID) fail(`Refusing after reset: detected ${target.projectId}.`);
  const apiUrl = new URL(target.apiUrl).origin;

  // 3. Synthetic owner and sign-in, through the browser-test provisioning.
  process.env.LOCAL_SUPABASE_PUBLISHABLE_KEY = target.publishableKey;
  process.env.LOCAL_SUPABASE_SERVICE_ROLE_KEY = target.serviceRoleKey;
  const session = await provisionBrowserFixtures(apiUrl, workdir, { ownerId: REVIEW_OWNER_ID, email: REVIEW_EMAIL });

  // 4. Seed the scenario relative to today in Asia/Tokyo.
  const today = tokyoDateParts(new Date()).date;
  const summary = await seedReviewScenario({
    apiUrl,
    publishableKey: target.publishableKey,
    token: session.access_token,
    ownerId: REVIEW_OWNER_ID,
    scenario: buildReviewScenario(today),
  });
  process.stdout.write(`Seeded ${JSON.stringify(summary)} for ${today} (Asia/Tokyo).\n`);

  // 5. Fresh gitignored output folder, then the app against the isolated stack.
  await rm(captureDir, { recursive: true, force: true });
  await mkdir(captureDir, { recursive: true });
  const mockupUrl = resolveMockupUrl();
  const storageState = JSON.parse(await readFile(path.resolve(repoRoot, AUTH_STATE_PATH), "utf8"));

  await assertPortFree(APP_PORT);
  const app = startApp(apiUrl, target.publishableKey);
  try {
    await waitForApp();
    const browser = await chromium.launch();
    try {
      for (const view of VIEWPORTS) {
        await captureDashboard(browser, view, storageState);
        if (mockupUrl) await captureMockup(browser, view, mockupUrl);
      }
      // One hidden-amounts capture on the desktop view, for the month cards and the Tracked assets total.
      await captureDashboard(browser, VIEWPORTS[0], storageState, { hidden: true });
    } finally {
      await browser.close();
    }
  } finally {
    await stopApp(app);
  }
  process.stdout.write(`Captures written to ${captureDir}\n`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  });
}
