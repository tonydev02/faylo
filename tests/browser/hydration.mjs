import { expect } from "@playwright/test";

// Helpers for tests that act on a control before the page is interactive (#154, #268).

// The app's JS waits at a gate until the test releases it, so hydration cannot start before the test acts.
export function holdAppScripts(page) {
  let release;
  const released = new Promise((resolve) => {
    release = resolve;
  });
  void page.route("**/_next/static/**", async (route) => {
    await released;
    await route.continue();
  });
  return release;
}

export function isHydrated(locator) {
  return locator.evaluate((element) => Object.keys(element).some((key) => key.startsWith("__reactProps")));
}

export async function waitForHydration(locator) {
  await expect.poll(() => isHydrated(locator), { timeout: 90_000 }).toBe(true);
  // React marks a node before it runs effects; listeners added in an effect (Alt+N, Escape) come after the commit.
  await locator.page().evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

// Holds only the app's JavaScript chunks. Stylesheets stay open: a held stylesheet blocks the inline scripts that the
// server uses to swap streamed content in, so the server-rendered controls would never appear (observed for #268).
export function holdAppJavaScript(page) {
  let release;
  const released = new Promise((resolve) => {
    release = resolve;
  });
  void page.route("**/_next/static/**/*.js", async (route) => {
    await released;
    await route.continue();
  });
  return release;
}
