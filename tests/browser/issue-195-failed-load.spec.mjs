// #195 G (P-031, approved part): a failed transaction-list load says the data has not changed and offers Try again. The
// transaction failure proxy fails every list_transactions call for this file, so the test lives in its own spec file and
// runs with the proxy (tests/browser/run.mjs). It is the only test in the file.
import assert from "node:assert/strict";
import { expect, test } from "@playwright/test";

const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };

for (const [label, viewport] of [["1440x900", DESKTOP], ["390x844", PHONE]]) {
  test.describe(`G: failed transaction-list load (${label})`, () => {
    test.use({ viewport });

    test("the failed list says the data has not changed and offers Try again", async ({ page, request }) => {
      const proxy = process.env.FAYLO_BROWSER_PROXY_URL ?? "";
      assert.ok(proxy, "the transaction failure proxy must be running for this file");
      const control = await request.post(`${proxy}/__control`, { data: { fail: ["/rest/v1/rpc/list_transactions"] } });
      assert.equal(control.status(), 200);
      await page.goto("/transactions");
      const alert = page.getByRole("alert").filter({ hasText: "Transactions could not be loaded." });
      await expect(alert).toContainText("Transactions could not be loaded. Your data has not changed.");
      await expect(alert.getByRole("link", { name: "Try again", exact: true })).toBeVisible();
      await expect(page.getByText("Transaction history is unavailable", { exact: false })).toHaveCount(0);
      await request.post(`${proxy}/__control`, { data: { fail: [] } });
    });
  });
}
