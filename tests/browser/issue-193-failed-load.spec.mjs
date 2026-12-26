// #193 L1: a failed load of the page's budgets says nothing changed and offers Try again. The failure proxy fails the listed
// paths for this file only (tests/browser/run.mjs), so the test lives in its own spec file. Always released in finally.
import assert from "node:assert/strict";
import { expect, test } from "@playwright/test";

const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };

for (const [label, viewport] of [["1440x900", DESKTOP], ["390x844", PHONE]]) {
  test.describe(`L1: the page cannot load its budgets (${label})`, () => {
    test.use({ viewport });

    test("the failed load says nothing changed and offers Try again; once the failure stops, Try again shows the page", async ({ page, request }) => {
      const proxy = process.env.FAYLO_BROWSER_PROXY_URL ?? "";
      assert.ok(proxy, "the failure proxy must be running for this file");
      try {
        const control = await request.post(`${proxy}/__control`, { data: { fail: ["/rest/v1/rpc/budgets_in_effect"] } });
        assert.equal(control.status(), 200);
        await page.goto("/categories/defaults");
        await expect(page.getByText("Default budgets unavailable", { exact: true })).toBeVisible();
        await expect(page.getByText("Faylo could not load your default budgets. Nothing was changed.", { exact: true })).toBeVisible();
        await expect(page.getByText("No default", { exact: true })).toHaveCount(0);
        await expect(page.locator(".cat-default-row, .cat-default-overall, .cat-default-edit")).toHaveCount(0);
        const retry = page.getByText("Try again", { exact: true });
        await expect(retry).toBeVisible();

        const release = await request.post(`${proxy}/__control`, { data: { fail: [] } });
        assert.equal(release.status(), 200, "the proxy stops the failure");
        await retry.click();
        await expect(page.getByRole("heading", { name: "Default budgets", exact: true })).toBeVisible();
        await expect(page.locator(".cat-default-overall")).toBeVisible();
      } finally {
        await request.post(`${proxy}/__control`, { data: { fail: [] } });
      }
    });
  });
}
