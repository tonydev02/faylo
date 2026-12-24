import { mkdir } from "node:fs/promises";
import path from "node:path";
import { expect, test } from "@playwright/test";

// Issue #164 (F13, F21): the reporting period is unavailable, or its save fails. The transaction error proxy
// (tests/browser/transaction-error-proxy.mjs, started by run.mjs for this file only) fails the named REST paths
// until the spec changes the list through POST /__control. Neither failure writes to the database.
const PROXY = process.env.FAYLO_BROWSER_PROXY_URL ?? "";
const SHOT_DIR = process.env.FAYLO_164_SHOTS_DIR ?? "";

async function failPaths(request, paths) {
  const response = await request.post(`${PROXY}/__control`, { data: { fail: paths } });
  expect(response.ok()).toBe(true);
}

async function shot(page, name) {
  if (!SHOT_DIR) return;
  await mkdir(SHOT_DIR, { recursive: true });
  await page.screenshot({ path: path.join(SHOT_DIR, `${name}.png`) });
}

for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  const size = `${viewport.width}x${viewport.height}`;
  const phone = viewport.width < 500;
  test.describe(`Settings reporting period failures at ${size} (#164)`, () => {
    test.use({ viewport, isMobile: phone, hasTouch: phone });

    test.afterEach(async ({ request }) => {
      await failPaths(request, []);
    });

    test(`when the period settings cannot be read, the alert replaces only the period row at ${size} (F13)`, async ({ page, request }) => {
      await failPaths(request, ["/rest/v1/rpc/reporting_period_preview"]);
      await page.goto("/settings");
      await expect(page.getByRole("alert").filter({ hasText: "Reporting period settings are unavailable. Try again later." })).toBeVisible();
      await expect(page.getByRole("button", { name: "Edit reporting period", exact: true })).toHaveCount(0);
      await expect(page.locator("#period-start-day")).toHaveCount(0);
      // Reporting currency and time zone stay; the payment methods section is still there.
      await expect(page.locator("#general .settings-readonly-list dd").first()).toHaveText("JPY");
      await expect(page.locator("#general .settings-readonly-list dd").nth(1)).not.toHaveText("");
      await expect(page.getByRole("heading", { level: 2, name: "Payment methods" })).toBeVisible();
      await shot(page, `general-unavailable-${size}`);
    });

    test(`a save that fails keeps the values and shows the save alert above the buttons at ${size} (F19, F21)`, async ({ page, request }) => {
      await page.goto("/settings");
      await page.getByRole("button", { name: "Edit reporting period", exact: true }).click();
      const startDay = page.locator("#period-start-day");
      const saved = await startDay.inputValue();
      const changed = saved === "21" ? "22" : "21";
      await startDay.selectOption(changed);
      await failPaths(request, ["/rest/v1/rpc/save_reporting_period_settings"]);
      await page.getByRole("button", { name: "Save reporting period" }).click();
      await expect(page.getByRole("alert").filter({ hasText: "The reporting period could not be saved. Try again." })).toBeVisible();
      await expect(startDay).toHaveValue(changed);
      await expect(page.getByRole("button", { name: "Save reporting period" })).toBeEnabled();
      await shot(page, `general-error-${size}`);
    });
  });
}
