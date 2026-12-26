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

// #165 moved the payment-method forms into drawers and #164 closed the reporting period form until its Edit button, so
// Settings no longer shows an editable form before React hydrates: the draft #154 lost there can no longer be typed.
// This holds that precondition. The pre-hydration baseline itself stays covered by the unit tests of draft-snapshot.
test("settings shows no editable form before it hydrates", async ({ page }) => {
  const releaseScripts = holdAppScripts(page);
  await page.goto("/settings", { waitUntil: "commit" });
  const editPeriod = page.getByRole("button", { name: "Edit reporting period", exact: true });
  await expect(editPeriod).toBeVisible();
  expect(await isHydrated(editPeriod), "the settings page is still server-rendered").toBe(false);
  await expect(page.locator("form[data-draft-key]:visible")).toHaveCount(0);
  await expect(page.getByLabel("Method name")).toHaveCount(0);

  releaseScripts();
  await waitForHydration(editPeriod);
});

// The frame's guards must see an edit that bypassed the change events (#154). Before the decision-time check, this
// navigation was not prompted. The transaction create form needs a seeded account and category (a fresh owner gets an
// "Add a category first" notice instead), so it is not covered here.
test("an edit the guard never recorded asks before the account drawer closes", async ({ page }) => {
  // The account drawer is modal, so the sidebar is unreachable while it is open; its close control is the guarded exit (#136).
  await page.goto("/accounts?create=account");
  const accountName = page.locator("#account-name");
  await waitForHydration(accountName);
  await accountName.evaluate((element) => {
    element.value = "Unrecorded account";
  });

  const dialogs = recordDialogs(page);
  await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).click();
  await expect.poll(() => dialogs.messages.length).toBe(1);
  dialogs.stop();
  await expect(page).toHaveURL(/\/accounts\?create=account$/);
  await expect(accountName).toHaveValue("Unrecorded account");
});

// Wrap-up S15: the Categories drawer compares its forms with the server values too (as the account drawer does), so an
// edit the change handlers never recorded asks before Close. Accepting the prompt closes the drawer with one prompt.
test("an edit the guard never recorded asks before the Categories drawer closes, once", async ({ page }) => {
  await page.goto("/categories?create=category");
  const categoryName = page.locator("#new-category-name");
  await waitForHydration(categoryName);
  await categoryName.evaluate((element) => {
    element.value = "Unrecorded category";
  });

  // The owner accepts the one prompt, so the drawer closes; a second prompt would be recorded here.
  const messages = [];
  page.on("dialog", (dialog) => {
    messages.push(dialog.message());
    void dialog.accept();
  });
  await page.getByRole("dialog", { name: "Add category", exact: true }).getByRole("button", { name: "Close", exact: true }).click();
  await expect(page).not.toHaveURL(/create=category/);
  expect(messages).toHaveLength(1);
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

// #137: Add account is a modal drawer over the list, so the avatar menu is covered while it is open and Sign out cannot be
// reached from it. The account draft is guarded where it can be left: the drawer's Close asks once and keeps the drawer
// open when refused. Sign out's own single prompt is covered by the settings test below.
test("an unsaved account draft asks once before the Add account drawer closes, and the drawer stays when refused", async ({ page }) => {
  await page.goto("/accounts?create=account");
  const accountName = page.locator("#account-name");
  await waitForHydration(accountName);
  await accountName.fill("Draft account");

  const dialogs = recordDialogs(page);
  await page.getByRole("dialog").getByRole("button", { name: "Close", exact: true }).click();
  dialogs.stop();
  expect(dialogs.messages).toEqual(["Discard your unsaved changes and continue?"]);
  await expect(page).toHaveURL(/\/accounts\?create=account$/);
  await expect(accountName).toHaveValue("Draft account");
});

// #165: the payment-method forms are in modal drawers, where Sign out cannot be reached, so the page's own draft is the
// reporting period. The sign-out still asks exactly once (#154).
test("a sign-out on settings with an unsaved reporting period draft asks once and stays when refused", async ({ page }) => {
  await page.goto("/settings");
  const editPeriod = page.getByRole("button", { name: "Edit reporting period", exact: true });
  const startDay = page.locator("#period-start-day");
  await waitForHydration(editPeriod);
  await editPeriod.click();
  await startDay.selectOption("17");

  const dialogs = recordDialogs(page);
  await page.locator(".settings-signout").click();
  dialogs.stop();
  expect(dialogs.messages).toEqual(["Discard your unsaved reporting period change and continue?"]);
  await expect(page).toHaveURL(/settings$/);
  await expect(startDay).toHaveValue("17");
});

// Keep this test last in the file: a sign-out that goes through ends the owner session that later tests need.
test("an untouched sign-out from the avatar menu goes through without a prompt", async ({ page }) => {
  // The list, with no drawer open: the modal drawer covers the avatar menu (#136). /accounts/new now opens that drawer (#137).
  await page.goto("/accounts");
  const accountMenu = page.getByRole("button", { name: "Account menu" });
  await waitForHydration(accountMenu);
  await accountMenu.click();
  const dialogs = recordDialogs(page);
  await page.locator("#account-menu").getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL(/\/login/);
  dialogs.stop();
  expect(dialogs.messages).toEqual([]);
});
