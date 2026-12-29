// #195 G (P-031, approved part): a failed transaction-list load says the data has not changed and offers Try again. The
// transaction failure proxy fails every list_transactions call for this file, so the test lives in its own spec file and
// runs with the proxy (tests/browser/run.mjs). It is the only test in the file.
import assert from "node:assert/strict";
import { expect, test } from "@playwright/test";
import { waitForHydration } from "./hydration.mjs";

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
        // The notice has the 1px danger edge (#195, card 8).
        await expect(alert).toHaveCSS("border-top-width", "1px");
        await expect(alert).toHaveCSS("border-top-color", "rgb(99, 63, 63)");
        await expect(page.getByText("Transaction history is unavailable", { exact: false })).toHaveCount(0);

        await waitForHydration(retry);
        // While the failure continues, Try again really asks again: its request reaches the server and the alert comes back.
        const isRetry = (req) => req.url().includes("/transactions") && req.headers()["rsc"] === "1";
        const retryRequest = page.waitForRequest(isRetry);
        const retryResponse = page.waitForResponse((res) => isRetry(res.request()));
        await retry.click();
        await retryRequest;
        await retryResponse;
        await expect(alert).toBeVisible();

        // The failure stops: Try again loads the list (its rows or its empty state are visible), and the alert is gone.
        const release = await request.post(`${proxy}/__control`, { data: { fail: [], listTransactions: "ok" } });
        assert.equal(release.status(), 200, "the proxy stops the failure");
        await retry.click();
        await expect(alert).toHaveCount(0);
        await expect(page.locator(".tx-list-card .tx-empty h2, .tx-row").first()).toBeVisible();
      } finally {
        await request.post(`${proxy}/__control`, { data: { fail: [] } });
      }
    });
  });
}
