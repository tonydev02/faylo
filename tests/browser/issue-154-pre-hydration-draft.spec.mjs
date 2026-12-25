import { expect, test } from "@playwright/test";

// #154: a draft that the draft guards never recorded through a change event must still be protected. Two ways a guard
// misses an edit: the edit is typed into server-rendered HTML before React hydrates (the owner is asked to act before
// the guards attach), or the value reaches the DOM with no change event (simulated below with a direct value write).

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

// Records the prompts and dismisses each one, so a refused prompt keeps the page where it is.
function recordDialogs(page) {
  const messages = [];
  const listener = (dialog) => {
    messages.push(dialog.message());
    void dialog.dismiss();
  };
  page.on("dialog", listener);
  return { messages, stop: () => page.off("dialog", listener) };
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

// The frame's guards must see an edit that bypassed the change events (#154). Before the decision-time check, this
// navigation was not prompted. The transaction create form needs a seeded account and category (a fresh owner gets an
// "Add a category first" notice instead), so it is not covered here.
test("an edit the guard never recorded asks before a sidebar link leaves the accounts create form", async ({ page }) => {
  await page.goto("/accounts?create=account");
  const accountName = page.locator("#account-name");
  await waitForHydration(accountName);
  await accountName.evaluate((element) => {
    element.value = "Unrecorded account";
  });

  const dialogs = recordDialogs(page);
  await page.locator("#app-sidebar").getByRole("link", { name: "Transactions", exact: true }).click();
  await expect.poll(() => dialogs.messages.length).toBe(1);
  dialogs.stop();
  await expect(page).toHaveURL(/\/accounts\?create=account$/);
  await expect(accountName).toHaveValue("Unrecorded account");
});

// No-prompt checks for the comparison: an untouched form, and a saved change, must not be treated as a draft.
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
  const editPeriod = page.getByRole("button", { name: "Edit reporting period", exact: true });
  const save = page.getByRole("button", { name: "Save reporting period" });
  try {
    await page.goto("/settings");
    await waitForHydration(startDay);
    // #164: the reporting period form opens under its row.
    await editPeriod.click();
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
    await editPeriod.click();
    await startDay.selectOption("1");
    await keepStartDay.check();
    await save.click();
    await expect(page).toHaveURL(/periodSaved=1/);
  }
});

test("an untouched category form closes without a prompt", async ({ page }) => {
  await page.goto("/categories?create=category");
  const categoryName = page.locator("#new-category-name");
  await waitForHydration(categoryName);
  await page.getByRole("dialog", { name: "Add category", exact: true }).getByRole("button", { name: "Close", exact: true }).click();
  await expect(page).not.toHaveURL(/create=category/);
});

test("a sign-out with an unsaved account draft asks once and stays when refused", async ({ page }) => {
  await page.goto("/accounts?create=account");
  const accountName = page.locator("#account-name");
  await waitForHydration(accountName);
  await accountName.fill("Draft account");

  const accountMenu = page.getByRole("button", { name: "Account menu" });
  await waitForHydration(accountMenu);
  await accountMenu.click();
  const dialogs = recordDialogs(page);
  await page.locator("#account-menu").getByRole("button", { name: "Sign out" }).click();
  dialogs.stop();
  expect(dialogs.messages).toEqual(["Discard your unsaved changes and continue?"]);
  await expect(page).toHaveURL(/create=account/);
});

test("a sign-out on settings with an unsaved payment-method draft asks once and stays when refused", async ({ page }) => {
  await page.goto("/settings");
  const methodName = page.getByLabel("Method name");
  await waitForHydration(methodName);
  await methodName.fill("Draft method");

  const dialogs = recordDialogs(page);
  await page.locator(".settings-signout").click();
  dialogs.stop();
  expect(dialogs.messages).toEqual(["Discard your unsaved payment-method changes and continue?"]);
  await expect(page).toHaveURL(/settings$/);
  await expect(methodName).toHaveValue("Draft method");
});

// Keep this test last in the file: a sign-out that goes through ends the owner session that later tests need.
test("an untouched sign-out from the avatar menu goes through without a prompt", async ({ page }) => {
  await page.goto("/accounts?create=account");
  const accountMenu = page.getByRole("button", { name: "Account menu" });
  await waitForHydration(accountMenu);
  await accountMenu.click();
  const dialogs = recordDialogs(page);
  await page.locator("#account-menu").getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login/);
  dialogs.stop();
  expect(dialogs.messages).toEqual([]);
});
