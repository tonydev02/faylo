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

test("a draft typed before the settings form hydrates still asks before leaving", async ({ page }) => {
  const releaseScripts = holdAppScripts(page);
  await page.goto("/settings", { waitUntil: "commit" });
  const methodName = page.getByLabel("Method name");
  await expect(methodName).toBeVisible();
  // The precondition of the test: the server-rendered form is not interactive yet when the draft is typed.
  expect(await isHydrated(methodName), "the settings form is still server-rendered").toBe(false);
  await methodName.fill("Draft method");

  releaseScripts();
  await expect.poll(() => isHydrated(methodName), { timeout: 90_000 }).toBe(true);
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
