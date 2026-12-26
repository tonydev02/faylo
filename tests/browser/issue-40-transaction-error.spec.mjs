import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { AUTH_STATE_PATH } from "./constants.mjs";

const ARTIFACTS = path.resolve(process.cwd(), "artifacts/issue-40");
const selectedId = "48c7e401-23c6-4c67-b70a-570af0a00040";

async function capture(page, filename) {
  await mkdir(ARTIFACTS, { recursive: true });
  await page.screenshot({ path: path.join(ARTIFACTS, `${filename}-viewport.png`) });
  await page.screenshot({ fullPage: true, path: path.join(ARTIFACTS, `${filename}-full.png`) });
}

async function captureViewport(page, filename) {
  await mkdir(ARTIFACTS, { recursive: true });
  await page.screenshot({ path: path.join(ARTIFACTS, `${filename}-viewport.png`) });
}

async function openUnavailable(page, deviceName) {
  const navigation = page.goto(`/transactions?selected=${selectedId}`, { waitUntil: "commit" });
  await expect(page.getByRole("status", { name: "Loading transactions" })).toBeVisible({ timeout: 10_000 });
  // #162: the navigation stays on screen while the route loads, so the rail never disappears and reappears.
  await expect(page.getByRole("navigation", { name: deviceName === "desktop" ? "Primary navigation" : "Mobile primary navigation", exact: true })).toBeVisible({ timeout: 1_000 });
  await captureViewport(page, `transaction-loading-${deviceName}`);
  await navigation;
  await expect(page.getByRole("heading", { name: "Transaction unavailable" })).toBeFocused({ timeout: 20_000 });
}

async function verifyBackTarget(page) {
  const back = page.getByRole("link", { name: "Back to transactions" });
  const box = await back.boundingBox();
  assert.ok(box && box.width >= 44 && box.height >= 44, "the unavailable inspector Back target must be at least 44×44px");
  await back.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: "Transactions", exact: true })).toBeVisible({ timeout: 20_000 });
  // #131: the search moved to the top bar, so focus returns to the list's first control, the Filters button.
  await expect(page.locator("#filter-btn")).toBeFocused({ timeout: 20_000 });
}

test("transaction query failure exposes loading and unavailable states with restored keyboard focus", async ({ page, browser }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openUnavailable(page, "desktop");
  await capture(page, "transaction-unavailable-desktop-before");
  await verifyBackTarget(page);
  await capture(page, "transaction-focus-restored-desktop-after");

  const mobileContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 1,
    isMobile: true,
    hasTouch: true,
    storageState: path.resolve(process.cwd(), AUTH_STATE_PATH),
  });
  const mobile = await mobileContext.newPage();
  await openUnavailable(mobile, "mobile");
  await capture(mobile, "transaction-unavailable-mobile-before");
  await verifyBackTarget(mobile);
  const dimensions = await mobile.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, viewportWidth: window.innerWidth }));
  assert.ok(dimensions.scrollWidth <= dimensions.viewportWidth, `unavailable mobile inspector overflows by ${dimensions.scrollWidth - dimensions.viewportWidth}px`);
  await capture(mobile, "transaction-focus-restored-mobile-after");
  await mobileContext.close();
});
