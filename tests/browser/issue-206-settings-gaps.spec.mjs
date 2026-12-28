import assert from "node:assert/strict";
import { expect, test } from "@playwright/test";
import { freshContext, waitForReact } from "./session.mjs";

// Issue #206: Settings gaps from the function audit of #157 (F1, F10, F16, F28, F37, F38, F48) and two guard issues. Synthetic data only.
const PERIOD_PROMPT = "Discard your unsaved reporting period change and continue?";

const editPeriod = (page) => page.getByRole("button", { name: "Edit reporting period", exact: true });

test.use({ viewport: { width: 1440, height: 900 } });

async function openSettings(page) {
  await page.goto("/settings");
  await waitForReact(editPeriod(page));
}

// Records every prompt and answers it as answer.accept says.
function recordPrompts(page) {
  const prompts = { messages: [], accept: false };
  page.on("dialog", (dialog) => {
    prompts.messages.push(dialog.message());
    void (prompts.accept ? dialog.accept() : dialog.dismiss());
  });
  return prompts;
}

test("latent 1: a reporting period draft given up at Sign out does not ask again on the login page", async ({ browser }) => {
  const context = await freshContext(browser, { viewport: { width: 1440, height: 900 } });
  try {
    const page = await context.newPage();
    await openSettings(page);
    await editPeriod(page).click();
    await page.locator("#period-start-day").selectOption("17");
    const prompts = recordPrompts(page);
    prompts.accept = true;
    await page.evaluate(() => { window.__sameDocument206 = true; });
    await page.locator(".settings-signout").click();
    await expect(page).toHaveURL(/\/login\?signed-out=1$/);
    expect(prompts.messages).toEqual([PERIOD_PROMPT]);
    // The redirect keeps the document, so the module's list of drafts is still the same one.
    expect(await page.evaluate(() => window.__sameDocument206 === true)).toBe(true);
    prompts.messages.length = 0;
    prompts.accept = false;
    await page.evaluate(() => window.history.back());
    await expect.poll(() => prompts.messages.length > 0 || !/signed-out=1/.test(page.url())).toBe(true);
    expect(prompts.messages).toEqual([]);
    await expect(page).not.toHaveURL(/signed-out=1/);
    expect(prompts.messages).toEqual([]);
  } finally {
    await context.close();
  }
});

test("latent 1: leaving Settings by a route no guard covers ends the draft; Back does not ask and shows the saved day", async ({ page }) => {
  await openSettings(page);
  const saved = await page.locator("#period-start-day").inputValue();
  assert.notEqual(saved, "17");
  await editPeriod(page).click();
  await page.locator("#period-start-day").selectOption("17");
  const prompts = recordPrompts(page);
  // A router push with no guarded link, as a redirect does.
  await page.evaluate(() => window.next.router.push("/accounts"));
  await expect(page).toHaveURL(/\/accounts$/);
  await expect(page.getByRole("heading", { level: 1, name: "Accounts", exact: true })).toBeVisible();
  await page.evaluate(() => window.history.back());
  await expect.poll(() => prompts.messages.length > 0 || /\/settings$/.test(page.url())).toBe(true);
  expect(prompts.messages).toEqual([]);
  await expect(page).toHaveURL(/\/settings$/);
  await waitForReact(editPeriod(page));
  await expect(page.locator("#period-start-day")).toHaveValue(saved);
  expect(prompts.messages).toEqual([]);
});
