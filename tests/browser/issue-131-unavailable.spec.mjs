import { mkdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";

// #131: the mockup's "History unavailable" state, captured at the three sizes. The runner starts the transaction failure
// proxy for this file only; with FAYLO_BROWSER_MISSING_FILTER_ERROR unset, every list_transactions call fails with 503.
const SHOTS = path.join(os.homedir(), ".cache", "faylo-redesign-notes", "131-shots");
const VIEWPORTS = [
  ["1440x900", { width: 1440, height: 900 }],
  ["1920x1000", { width: 1920, height: 1000 }],
  ["390x844", { width: 390, height: 844 }],
];

test("the history-unavailable state shows one alert and no list, count or pager", async ({ page }) => {
  await mkdir(SHOTS, { recursive: true });
  await page.goto("/transactions");
  const alert = page.getByRole("alert").filter({ hasText: "Transactions could not be loaded. Your data has not changed." }); // #195 (P-031): was "Transaction history is unavailable."
  await expect(alert).toBeVisible({ timeout: 15_000 });
  await expect(page.locator(".tx-row")).toHaveCount(0);
  await expect(page.locator(".tx-count")).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Transaction history pages" })).toHaveCount(0);

  for (const [label, size] of VIEWPORTS) {
    await page.setViewportSize(size);
    await page.goto("/transactions");
    await expect(alert).toBeVisible({ timeout: 15_000 });
    await page.addStyleTag({ content: "nextjs-portal, [data-nextjs-dev-tools-button] { display: none !important; }" });
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(SHOTS, `unavailable-${label}.png`) });
  }
});
