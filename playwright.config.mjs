import { defineConfig } from "@playwright/test";
import path from "node:path";
import { APP_ORIGIN, AUTH_STATE_PATH } from "./tests/browser/constants.mjs";

const localSupabaseUrl = process.env.LOCAL_SUPABASE_URL ?? "";
if (!localSupabaseUrl || !["127.0.0.1", "localhost", "[::1]"].includes(new URL(localSupabaseUrl).hostname)) {
  throw new Error("Browser tests require `npm run test:browser` and local Supabase; hosted projects are rejected.");
}
const transactionErrorProxyUrl = process.env.FAYLO_BROWSER_PROXY_URL ?? "";
if (transactionErrorProxyUrl && !["127.0.0.1", "localhost", "[::1]"].includes(new URL(transactionErrorProxyUrl).hostname)) {
  throw new Error("The transaction failure proxy must use a loopback URL.");
}

// The app runs as a production build (`next start`) by default, which run.mjs builds first. FAYLO_BROWSER_DEV=1
// keeps the older `next dev` server for local debugging. NEXT_PUBLIC_* values are inlined at build time, so the
// production server must be built with the same values it runs with (run.mjs does this).
const appEnv = {
  NEXT_PUBLIC_SUPABASE_URL: transactionErrorProxyUrl || localSupabaseUrl,
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: process.env.LOCAL_SUPABASE_PUBLISHABLE_KEY ?? "",
  SUPABASE_OWNER_USER_ID: process.env.SUPABASE_OWNER_USER_ID ?? "",
  APP_URL: APP_ORIGIN,
  FAYLO_BROWSER_TEST: "1",
};
const appCommand = process.env.FAYLO_BROWSER_DEV === "1" ? "npm run dev" : "npm run start";
const appServer = {
  command: `${appCommand} -- --hostname 127.0.0.1 --port 3115`,
  url: `${APP_ORIGIN}/login`,
  timeout: 120_000,
  reuseExistingServer: false,
  env: appEnv,
};
const proxyServer = {
  command: "node tests/browser/transaction-error-proxy.mjs",
  url: `${transactionErrorProxyUrl}/health`,
  timeout: 30_000,
  reuseExistingServer: false,
  env: {
    LOCAL_SUPABASE_URL: localSupabaseUrl,
    FAYLO_BROWSER_PROXY_URL: transactionErrorProxyUrl,
    FAYLO_BROWSER_MISSING_FILTER_ERROR: process.env.FAYLO_BROWSER_MISSING_FILTER_ERROR ?? "",
  },
};

export default defineConfig({
  testDir: "./tests/browser",
  testMatch: "**/*.spec.mjs",
  fullyParallel: false,
  workers: 1,
  timeout: 180_000,
  reporter: "list",
  globalSetup: "./tests/browser/global-setup.mjs",
  use: {
    baseURL: APP_ORIGIN,
    storageState: path.resolve(process.cwd(), AUTH_STATE_PATH),
    viewport: { width: 1440, height: 1000 },
    trace: "retain-on-failure",
  },
  webServer: transactionErrorProxyUrl ? [proxyServer, appServer] : appServer,
});
