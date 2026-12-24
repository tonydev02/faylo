import { expect, test } from "@playwright/test";

// #154: a draft typed into server-rendered HTML before React hydrates must still be protected. The app's JS is held at a
// gate until the draft is typed, so the form is visible but not interactive when the owner types. The test releases the
// gate and waits for hydration before it clicks, the way the owner would.

// The app's JS waits at a gate until the test releases it, so hydration cannot start before the draft is typed.
function holdAppScripts(page) {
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

function isHydrated(locator) {
  return locator.evaluate((element) => Object.keys(element).some((key) => key.startsWith("__reactProps")));
}

async function waitForHydration(locator) {
  await expect.poll(() => isHydrated(locator), { timeout: 90_000 }).toBe(true);
}

test("a draft typed before the settings form hydrates still asks before leaving", async ({ page }) => {
  const releaseScripts = holdAppScripts(page);
  await page.goto("/settings", { waitUntil: "commit" });
  const methodName = page.getByLabel("Method name");
  await expect(methodName).toBeVisible();
  // The precondition of the test: the server-rendered form is not interactive yet when the draft is typed.
  expect(await isHydrated(methodName), "the settings form is still server-rendered").toBe(false);
  await methodName.fill("Draft method");

  releaseScripts();
  await waitForHydration(methodName);
  // The confirm blocks the page, so the click is not awaited until the prompt is answered.
  const dialogPromise = page.waitForEvent("dialog", { timeout: 20_000 });
  const navigationClick = page.getByRole("link", { name: "Manage categories" }).click();
  const dialog = await dialogPromise;
  expect(dialog.message()).toMatch(/unsaved payment-method changes/);
  await dialog.dismiss();
  await navigationClick;

  await expect(page).toHaveURL(/settings$/);
  await expect(methodName).toHaveValue("Draft method");
});

// No-prompt checks for the mount-time comparison: an untouched form, and a saved change, must not be treated as a draft.
// A prompt here would cancel the navigation (Playwright dismisses the dialog), so the URL shows the outcome.

test("an untouched settings page leaves without a prompt", async ({ page }) => {
  await page.goto("/settings");
  const manageCategories = page.getByRole("link", { name: "Manage categories" });
  await waitForHydration(manageCategories);
  await manageCategories.click();
  await expect(page).toHaveURL(/\/categories$/);
});

test("a saved reporting period leaves without a prompt", async ({ page }) => {
  const startDay = page.locator("#period-start-day");
  const keepStartDay = page.getByRole("radio", { name: "Keep the start day" });
  const save = page.getByRole("button", { name: "Save reporting period" });
  try {
    await page.goto("/settings");
    await waitForHydration(startDay);
    await startDay.selectOption("25");
    await page.getByRole("radio", { name: "Move to the previous business day" }).check();
    await save.click();
    await expect(page).toHaveURL(/periodSaved=1/);
    await expect(startDay).toHaveValue("25");

    const manageCategories = page.getByRole("link", { name: "Manage categories" });
    await waitForHydration(manageCategories);
    await manageCategories.click();
    await expect(page).toHaveURL(/\/categories$/);
  } finally {
    // Restore the default period so later tests in the run see calendar months (as settings.spec.mjs does).
    await page.goto("/settings");
    await waitForHydration(startDay);
    await startDay.selectOption("1");
    await keepStartDay.check();
    await save.click();
    await expect(page).toHaveURL(/periodSaved=1/);
  }
});

// Not a sign-out: an unprompted sign-out ends the owner session that later browser tests in the run share.
test("an untouched accounts create form leaves through the sidebar without a prompt", async ({ page }) => {
  await page.goto("/accounts?create=account");
  const transactionsLink = page.locator("#app-sidebar").getByRole("link", { name: "Transactions", exact: true });
  await waitForHydration(transactionsLink);
  await transactionsLink.click();
  await expect(page).toHaveURL(/\/transactions$/);
});

test("an untouched transaction form leaves through the sidebar without a prompt", async ({ page }) => {
  await page.goto("/transactions?create=expense");
  const accountsLink = page.locator("#app-sidebar").getByRole("link", { name: "Accounts", exact: true });
  await waitForHydration(accountsLink);
  await accountsLink.click();
  await expect(page).toHaveURL(/\/accounts$/);
});
