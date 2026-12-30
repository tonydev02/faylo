import { defineConfig } from "@playwright/test";
import path from "node:path";
import { APP_ORIGIN, AUTH_STATE_PATH, PRODUCTION, PRODUCTION_SERVER_ORIGIN, PRODUCTION_SUPABASE_ORIGIN } from "./tests/browser/constants.mjs";

const localSupabaseUrl = process.env.LOCAL_SUPABASE_URL ?? "";
if (!localSupabaseUrl || !["127.0.0.1", "localhost", "[::1]"].includes(new URL(localSupabaseUrl).hostname)) {
  throw new Error("Browser tests require `npm run test:browser` and local Supabase; hosted projects are rejected.");
}
const transactionErrorProxyUrl = process.env.FAYLO_BROWSER_PROXY_URL ?? "";
if (transactionErrorProxyUrl && !["127.0.0.1", "localhost", "[::1]"].includes(new URL(transactionErrorProxyUrl).hostname)) {
  throw new Error("The transaction failure proxy must use a loopback URL.");
}

// The built app (#253). run.mjs has built it with the same addresses and has put HTTPS in front of it.
const productionServer = {
  command: `node node_modules/next/dist/bin/next start --hostname 127.0.0.1 --port ${new URL(PRODUCTION_SERVER_ORIGIN).port}`,
  url: `${PRODUCTION_SERVER_ORIGIN}/login`,
  timeout: 60_000,
  reuseExistingServer: false,
  env: {
    NODE_ENV: "production",
    NEXT_PUBLIC_SUPABASE_URL: PRODUCTION_SUPABASE_ORIGIN,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: process.env.LOCAL_SUPABASE_PUBLISHABLE_KEY ?? "",
    SUPABASE_OWNER_USER_ID: process.env.SUPABASE_OWNER_USER_ID ?? "",
    APP_URL: APP_ORIGIN,
    FAYLO_BROWSER_TEST: "1",
  },
};

export default defineConfig({
  testDir: PRODUCTION ? "./tests" : "./tests/browser",
  testMatch: "**/*.spec.mjs",
  fullyParallel: false,
  workers: 1,
  timeout: 180_000,
  reporter: "list",
  globalSetup: "./tests/browser/global-setup.mjs",
  use: {
    baseURL: APP_ORIGIN,
    // The production run uses a throwaway certificate. The policy itself is never bypassed (bypassCSP stays off).
    ignoreHTTPSErrors: PRODUCTION,
    storageState: path.resolve(process.cwd(), AUTH_STATE_PATH),
    viewport: { width: 1440, height: 1000 },
    // CI keeps a screenshot of each failed test next to its trace (#154). Local runs are unchanged.
    screenshot: process.env.CI ? "only-on-failure" : "off",
    trace: "retain-on-failure",
  },
  webServer: PRODUCTION ? productionServer : transactionErrorProxyUrl
    ? [
      {
        command: "node tests/browser/transaction-error-proxy.mjs",
        url: `${transactionErrorProxyUrl}/health`,
        timeout: 30_000,
        reuseExistingServer: false,
        env: {
          LOCAL_SUPABASE_URL: localSupabaseUrl,
          FAYLO_BROWSER_PROXY_URL: transactionErrorProxyUrl,
          FAYLO_BROWSER_MISSING_FILTER_ERROR: process.env.FAYLO_BROWSER_MISSING_FILTER_ERROR ?? "",
        },
      },
      {
        command: "npm run dev -- --hostname 127.0.0.1 --port 3115",
        url: `${APP_ORIGIN}/login`,
        timeout: 120_000,
        reuseExistingServer: false,
        env: {
          NEXT_PUBLIC_SUPABASE_URL: transactionErrorProxyUrl,
          NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: process.env.LOCAL_SUPABASE_PUBLISHABLE_KEY ?? "",
          SUPABASE_OWNER_USER_ID: process.env.SUPABASE_OWNER_USER_ID ?? "",
          APP_URL: APP_ORIGIN,
          FAYLO_BROWSER_TEST: "1",
        },
      },
    ]
    : {
      command: "npm run dev -- --hostname 127.0.0.1 --port 3115",
      url: `${APP_ORIGIN}/login`,
      timeout: 120_000,
      reuseExistingServer: false,
      env: {
        NEXT_PUBLIC_SUPABASE_URL: localSupabaseUrl,
        NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: process.env.LOCAL_SUPABASE_PUBLISHABLE_KEY ?? "",
        SUPABASE_OWNER_USER_ID: process.env.SUPABASE_OWNER_USER_ID ?? "",
        APP_URL: APP_ORIGIN,
        FAYLO_BROWSER_TEST: "1",
        // Loads the market price stand-in into the server (#272), for the one spec that sets this file.
        ...(process.env.FAYLO_BROWSER_MARKET_FILE ? { NODE_OPTIONS: "--import ./tests/browser/market-feeds.mjs" } : {}),
      },
    },
});
