import assert from "node:assert/strict";
import { expect, test } from "@playwright/test";
import { waitForHydration } from "./hydration.mjs";

test.describe("desktop shell", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("sidebar, keyboard search, avatar menu, and no runtime Google font requests", async ({ page }) => {
    const googleRequests = [];
    page.on("request", (request) => {
      if (new URL(request.url()).hostname.includes("google")) googleRequests.push(request.url());
    });

    await page.goto("/transactions");
    const sidebar = page.locator("#app-sidebar");
    await expect(sidebar).toBeVisible();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("link", { name: "Skip to main content" })).toBeFocused();

    for (const label of ["Dashboard", "Accounts", "Transactions", "Categories"]) {
      await expect(sidebar.getByRole("link", { name: label, exact: true })).toBeVisible();
    }
    await expect(sidebar.getByRole("link", { name: "Settings", exact: true })).toHaveCount(0);
    await expect(sidebar.getByText("Bank & cash")).toHaveCount(0);
    const activeLink = sidebar.getByRole("link", { name: "Transactions", exact: true });
    await expect(activeLink).toHaveAttribute("aria-current", "page");
    await expect(activeLink).toHaveCSS("background-color", "rgb(34, 43, 39)");

    // A first visit starts expanded (owner decision 2026-12-24).
    const toggle = sidebar.getByRole("button", { name: "Collapse sidebar" });
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    const expandedLabel = await sidebar.locator(".sidebar-label", { hasText: "Transactions" }).boundingBox();
    assert.ok(expandedLabel && expandedLabel.width > 40, "labels are shown while the sidebar is expanded");
    // Keyboard activation: the Next.js dev indicator sits over the bottom-left corner in development.
    await waitForHydration(toggle);
    await toggle.focus();
    await page.keyboard.press("Enter");
    await expect(sidebar.getByRole("button", { name: "Expand sidebar" })).toHaveAttribute("aria-expanded", "false");
    const collapsedLabel = await sidebar.locator(".sidebar-label", { hasText: "Transactions" }).boundingBox();
    assert.ok(collapsedLabel && collapsedLabel.width <= 2, "labels are visually hidden once the sidebar is collapsed");
    await page.keyboard.press("Enter");
    await expect(sidebar.getByRole("button", { name: "Collapse sidebar" })).toHaveAttribute("aria-expanded", "true");

    await page.keyboard.press("Control+k");
    await expect(page.locator("#header-search-input")).toBeFocused();
    await page.locator("#header-search-input").fill("Lunch");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/transactions\?q=Lunch$/);

    // The search submit loads a new document; retry until its client code has attached the shortcut listener.
    await expect(async () => {
      await page.keyboard.press("Control+k");
      await expect(page.locator("#header-search-input")).toBeFocused({ timeout: 1000 });
    }).toPass();

    await page.getByRole("button", { name: "Account menu" }).click();
    const menu = page.locator("#account-menu");
    await expect(menu.getByRole("button", { name: "Sign out" })).toBeVisible();
    await menu.getByRole("link", { name: "Settings" }).click();
    await expect(page).toHaveURL(/\/settings$/);

    expect(googleRequests).toEqual([]);
  });

  test("avatar menu ignores a focus-out with no target and closes when focus moves outside", async ({ page }) => {
    await page.goto("/transactions");
    await waitForHydration(page.getByRole("button", { name: "Account menu" }));
    await page.getByRole("button", { name: "Account menu" }).click();
    const menu = page.locator("#account-menu");
    await expect(menu).toBeVisible();

    // Safari does not focus buttons on click, so a menu item click can report no focus target.
    await menu.getByRole("link", { name: "Settings" }).evaluate((element) => {
      element.dispatchEvent(new FocusEvent("focusout", { bubbles: true, relatedTarget: null }));
    });
    await expect(menu).toBeVisible();

    await menu.getByRole("link", { name: "Settings" }).evaluate((element) => {
      element.dispatchEvent(new FocusEvent("focusout", { bubbles: true, relatedTarget: document.body }));
    });
    await expect(menu).toHaveCount(0);
  });

  test("Sign out from the avatar menu asks before discarding a dirty draft", async ({ page }) => {
    // #137: the Add account drawer is modal and covers the header, so its draft cannot be left through the avatar menu. The
    // dirty draft here is the reporting period on Settings, whose Edit form is not modal. The sign-out asks once and stays.
    await page.goto("/settings");
    const editPeriod = page.getByRole("button", { name: "Edit reporting period", exact: true });
    await expect(editPeriod).toBeVisible();
    const startDay = page.locator("#period-start-day");
    // The Edit button does nothing until React hydrates, so the test waits for it before clicking (test readiness only).
    await expect.poll(() => editPeriod.evaluate((element) => Object.keys(element).some((key) => key.startsWith("__reactProps"))), { timeout: 90_000 }).toBe(true);
    await editPeriod.click();
    await startDay.selectOption("17");

    const accountMenu = page.getByRole("button", { name: "Account menu" });
    await expect.poll(() => accountMenu.evaluate((element) => Object.keys(element).some((key) => key.startsWith("__reactProps"))), { timeout: 90_000 }).toBe(true);
    await accountMenu.click();
    const dialogPromise = page.waitForEvent("dialog");
    // The confirm blocks the page, so the click is not awaited until the prompt is answered.
    const signOutClick = page.locator("#account-menu").getByRole("button", { name: "Sign out" }).click();
    const dialog = await dialogPromise;
    expect(dialog.message()).toBe("Discard your unsaved reporting period change and continue?");
    await dialog.dismiss();
    await signOutClick;

    await expect(page).toHaveURL(/\/settings$/);
    await expect(startDay).toHaveValue("17");
  });
});

test.describe("phone shell", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("search opens from an icon across the header, Escape returns focus, and Settings stays in the avatar menu", async ({ page }) => {
    await page.goto("/transactions");
    const searchButton = page.getByRole("button", { name: "Search transactions" });
    await expect(searchButton).toBeVisible();
    await expect(searchButton).toHaveAttribute("aria-expanded", "false");
    await searchButton.click();
    await expect(page.locator("#header-search-input")).toBeFocused();
    await expect(searchButton).toHaveAttribute("aria-expanded", "true");

    const header = await page.locator(".app-header").boundingBox();
    const overlay = await page.locator("#header-search").boundingBox();
    assert.ok(header && overlay, "header and search overlay are measurable");
    assert.ok(Math.abs(overlay.width - header.width) < 2, `search overlay spans the header width (${overlay.width} vs ${header.width})`);

    await page.keyboard.press("Escape");
    await expect(page.locator("#header-search-input")).toBeHidden();
    await expect(searchButton).toBeFocused();

    await expect(page.getByRole("navigation", { name: "Mobile primary navigation" })).toBeVisible();
    await page.getByRole("button", { name: "Account menu" }).click();
    await expect(page.locator("#account-menu").getByRole("link", { name: "Settings" })).toBeVisible();
    await searchButton.click();
    await expect(page.locator("#account-menu")).toHaveCount(0);

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(overflow <= 0, `no horizontal scroll at 390px (overflow ${overflow}px)`);
  });

  // #215: the search opens before React has attached its handlers. The browser opens the form itself.
  test("before the page is interactive, the search opens, keeps its text and is taken over by the page", async ({ page }) => {
    let release;
    const released = new Promise((resolve) => { release = resolve; });
    // Only the scripts wait; the styles live under the same path and must load.
    await page.route("**/_next/static/**", async (route) => {
      if (route.request().resourceType() === "script") await released;
      await route.continue();
    });
    const isHydrated = (locator) => locator.evaluate((element) => Object.keys(element).some((key) => key.startsWith("__reactProps")));
    const button = page.getByRole("button", { name: "Search transactions" });
    const input = page.locator("#header-search-input");
    const form = page.locator("#header-search");
    try {
      await page.goto("/", { waitUntil: "commit" });
      await expect(button).toBeVisible();
      await expect(button).toHaveAttribute("popovertarget", "header-search");
      await expect(button).not.toHaveAttribute("aria-expanded", /.*/);
      await button.click();
      await expect(input).toBeVisible();
      expect(await isHydrated(button), "the page is not interactive yet").toBe(false);
      const header = await page.locator(".app-header").boundingBox();
      const overlay = await form.boundingBox();
      assert.ok(header && overlay && Math.abs(overlay.width - header.width) < 2, "the search spans the header");
      assert.ok(Math.abs(overlay.y - (header.y + header.height)) <= 1.5, "the search sits under the header");
      await input.fill("Lun");
    } finally {
      release();
    }
    await expect.poll(() => isHydrated(button), { timeout: 90_000 }).toBe(true);
    await expect(button).toHaveAttribute("aria-expanded", "true");
    await expect(button).not.toHaveAttribute("popovertarget", /.*/);
    await expect(input).toBeVisible();
    await expect(input).toHaveValue("Lun");
    await expect(input).toBeFocused();
    expect(await form.evaluate((element) => element.matches(":popover-open"))).toBe(false);
    await page.keyboard.press("Escape");
    await expect(input).toBeHidden();
    await expect(button).toBeFocused();
    // Escape also clears the text: the browser does that in every search field.
    await expect(input).toHaveValue("");
    // One tap opens and one tap closes: the browser and the page never both handle a tap.
    await button.click();
    await expect(button).toHaveAttribute("aria-expanded", "true");
    await expect(input).toBeVisible();
    await expect(input).toBeFocused();
    expect(await form.evaluate((element) => element.matches(":popover-open"))).toBe(false);
    await input.fill("Din");
    await button.click();
    await expect(button).toHaveAttribute("aria-expanded", "false");
    await expect(input).toBeHidden();
    // Closing with the button keeps the text.
    await button.click();
    await expect(input).toBeVisible();
    await expect(input).toHaveValue("Din");
  });

  test.describe("without scripts", () => {
    test.use({ javaScriptEnabled: false });

    test("the search opens and submits", async ({ page }) => {
      await page.goto("/");
      await page.getByRole("button", { name: "Search transactions" }).click();
      await page.locator("#header-search-input").fill("Lunch");
      await page.locator("#header-search-input").press("Enter");
      await expect(page).toHaveURL(/\/transactions\?q=Lunch$/);
    });
  });
});
