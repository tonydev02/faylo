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

    test("the failed list says the data has not changed and offers Try again, which loads the list once the failure stops", async ({ page, request }) => {
      const proxy = process.env.FAYLO_BROWSER_PROXY_URL ?? "";
      assert.ok(proxy, "the transaction failure proxy must be running for this file");
      const alert = page.getByRole("alert").filter({ hasText: "Transactions could not be loaded." });
      try {
        const control = await request.post(`${proxy}/__control`, { data: { fail: ["/rest/v1/rpc/list_transactions"] } });
        assert.equal(control.status(), 200);
        await page.goto("/transactions");
        await expect(alert).toContainText("Transactions could not be loaded. Your data has not changed.");
        const retry = alert.getByRole("link", { name: "Try again", exact: true });
        await expect(retry).toBeVisible();
        // "Try again" is its own line: its box starts below the message text.
        const message = await alert.locator("p").boundingBox();
        const link = await retry.boundingBox();
        assert.ok(message && link, "the message and the retry link are measurable");
        assert.ok(link.y >= message.y + message.height - 1, `Try again (top ${link.y}px) starts below the message (bottom ${message.y + message.height}px)`);
        await expect(retry).toHaveCSS("color", "rgb(128, 199, 162)");
        await expect(retry).toHaveCSS("text-decoration-line", "underline");
        await expect(page.getByText("Transaction history is unavailable", { exact: false })).toHaveCount(0);

        // The failure stops, and Try again loads the list: the alert is gone.
        // The proxy lets list_transactions through again (its default is to fail every call), then Try again reloads the list.
        await request.post(`${proxy}/__control`, { data: { fail: [], listTransactions: "ok" } });
        await retry.click();
        await expect(alert).toHaveCount(0);
      } finally {
        await request.post(`${proxy}/__control`, { data: { fail: [] } });
      }
    });
  });
}
