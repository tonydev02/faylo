import assert from "node:assert/strict";
import { expect, test } from "@playwright/test";
import { expectWorkspaceAction, seedFlowOwner } from "./transactions-flow.mjs";
import { chooseAccount } from "./account-chooser.mjs";
import { waitForHydration } from "./hydration.mjs";

// Fresh owner, part 4 of 4 (#187): a seeded history pages, keeps its scroll position, and asks before a drawer with edits is
// closed. Its own owner (run.mjs), seeded through the API with the cash account, Pocket cash and Transit.
test.describe.configure({ mode: "serial" });

test("fresh-owner pagination: a seeded history pages, keeps its scroll position and asks before closing a drawer with edits", async ({ page, request }) => {
  await seedFlowOwner(request, { categories: { Transit: "expense" } });
  for (let index = 0; index < 40; index += 1) {
    await page.goto("/transactions?create=expense");
    await page.getByLabel("Amount", { exact: true }).fill("1");
    await page.getByLabel("Category").selectOption({ label: "Transit" });
    await chooseAccount(page, "Payment method and account", { name: "Browser cash account", detail: "Pocket cash · Cash" });
    await page.getByLabel(/Merchant or source/).fill(`Pagination seed ${index + 1}`);
    await page.getByRole("button", { name: "Save transaction" }).click();
    await expectWorkspaceAction(page, "notice", "created");
  }

  await page.goto("/transactions");
  // The page scrolls as in the mockup (#131): the list card grows with its rows and the window carries the position.
  await expect(page.locator(".tx-list-card")).toBeVisible();
  await waitForHydration(page.getByRole("link", { name: "Add transaction" }));
  const scrollDiagnostics = await page.evaluate(() => {
    window.scrollTo({ top: 160, behavior: "instant" });
    return {
      initialScroll: window.scrollY,
      clientHeight: window.innerHeight,
      scrollHeight: document.documentElement.scrollHeight,
      viewport: { width: window.innerWidth, height: window.innerHeight },
      rows: document.querySelectorAll("[data-master-item-id]").length,
      totalCount: document.querySelector(".tx-count")?.textContent ?? null,
    };
  });
  // #161: a full page is ten rows. The seeded rows are on later pages; this page only has to overflow the viewport.
  assert.ok(scrollDiagnostics.rows >= 10, `pagination fixture should render enough rows: ${JSON.stringify(scrollDiagnostics)}`);
  assert.ok(scrollDiagnostics.scrollHeight > scrollDiagnostics.clientHeight, `transaction page should overflow its viewport: ${JSON.stringify(scrollDiagnostics)}`);
  const initialScroll = scrollDiagnostics.initialScroll;
  assert.ok(initialScroll > 0, `transaction page should have a scrollable history: ${JSON.stringify(scrollDiagnostics)}`);
  await page.getByRole("link", { name: "Add transaction" }).click();
  await page.getByLabel("Amount", { exact: true }).fill("25");
  await page.getByLabel("Category").selectOption({ label: "Transit" });
  await chooseAccount(page, "Payment method and account", { name: "Browser cash account", detail: "Pocket cash · Cash" });
  await page.getByLabel(/Merchant or source/).fill("Scroll-preserved action");
  await page.getByRole("button", { name: "Save transaction" }).click();
  await expectWorkspaceAction(page, "notice", "created");
  await expect(page).not.toHaveURL(/listScroll=/);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(initialScroll);

  await page.goto("/transactions");
  await expect(page.getByRole("link", { name: "Next page", exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Add transaction" }).click();
  await page.getByLabel("Amount", { exact: true }).fill("500");
  // #132: the drawer is modal, so the list's pager is reached through the drawer's Close, which asks first.
  const cancelPageWarningPromise = page.waitForEvent("dialog");
  const cancelPageClose = page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).click();
  const cancelPageWarning = await cancelPageWarningPromise;
  await cancelPageWarning.dismiss();
  await cancelPageClose;
  await expect(page).toHaveURL(/create=expense/);
  await expect(page.getByLabel("Amount", { exact: true })).toHaveValue("500");

  const confirmPageWarningPromise = page.waitForEvent("dialog");
  const confirmPageClose = page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).click();
  const confirmPageWarning = await confirmPageWarningPromise;
  await confirmPageWarning.accept();
  await confirmPageClose;
  await expect(page).not.toHaveURL(/create=expense/);
  await page.getByRole("link", { name: "Next page", exact: true }).click();
  await expect(page).toHaveURL(/page=2/);
  await expect(page.getByRole("link", { name: "Add transaction" })).toBeVisible();
});
