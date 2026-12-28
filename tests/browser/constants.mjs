export const TEST_OWNER_ID = process.env.FAYLO_BROWSER_TEST_OWNER_ID ?? "c3333333-3333-4333-8333-333333333333";
export const TEST_EMAIL = process.env.FAYLO_BROWSER_TEST_EMAIL ?? "issue5-browser@local.test";
export const TEST_PASSWORD = "Faylo-local-browser-only-2026";
// FAYLO_BROWSER_PRODUCTION=1 runs PRODUCTION_SPECS against a production build behind HTTPS (#253, production-app.mjs).
export const PRODUCTION = process.env.FAYLO_BROWSER_PRODUCTION === "1";
export const APP_ORIGIN = PRODUCTION ? "https://127.0.0.1:3116" : "http://127.0.0.1:3115";
export const PRODUCTION_SUPABASE_ORIGIN = "https://127.0.0.1:3119";
export const PRODUCTION_SERVER_ORIGIN = "http://127.0.0.1:3120";
export const PRODUCTION_SPECS = [
  "tests/production/smoke.spec.mjs",
  "tests/browser/issue-246-security-headers.spec.mjs",
  "tests/browser/shell.spec.mjs",
];
export const AUTH_STATE_PATH = "test-results/.auth/browser-owner.json";
