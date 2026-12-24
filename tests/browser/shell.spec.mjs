import assert from "node:assert/strict";
import { expect, test } from "@playwright/test";

test.describe("desktop shell", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("icon-only sidebar, keyboard search, avatar menu, and no runtime Google font requests", async ({ page }) => {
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
    await expect(activeLink).toHaveCSS("background-color", "rgb(23, 74, 57)");

    const toggle = sidebar.getByRole("button", { name: "Expand sidebar" });
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    const collapsedLabel = await sidebar.locator(".sidebar-label", { hasText: "Transactions" }).boundingBox();
    assert.ok(collapsedLabel && collapsedLabel.width <= 2, "labels are visually hidden while the sidebar is collapsed");
    // Keyboard activation: the Next.js dev indicator sits over the bottom-left corner in development.
    await toggle.focus();
    await page.keyboard.press("Enter");
    await expect(sidebar.getByRole("button", { name: "Collapse sidebar" })).toHaveAttribute("aria-expanded", "true");
    const expandedLabel = await sidebar.locator(".sidebar-label", { hasText: "Transactions" }).boundingBox();
    assert.ok(expandedLabel && expandedLabel.width > 40, "labels are shown once the sidebar is expanded");
    await page.keyboard.press("Enter");
    await expect(sidebar.getByRole("button", { name: "Expand sidebar" })).toHaveAttribute("aria-expanded", "false");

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
    // The accounts create form needs no seeded setup, so a fresh test owner can dirty it.
    await page.goto("/accounts?create=account");
    const accountName = page.getByLabel("Account name");
    await expect(accountName).toBeVisible();
    // Wait for hydration before typing and clicking. A draft typed before hydration is marked dirty on mount (#154). The
    // sign-out guard's document listener attaches in an effect after hydration, so a click in the moments between the menu
    // becoming interactive and that effect is not guarded. This wait keeps the test out of that window; the window is a
    // known residual in the app (see PR #170) and has no deterministic browser test.
    await expect.poll(() => accountName.evaluate((element) => Object.keys(element).some((key) => key.startsWith("__reactProps"))), { timeout: 90_000 }).toBe(true);
    await accountName.fill("Draft account");

    const accountMenu = page.getByRole("button", { name: "Account menu" });
    await expect.poll(() => accountMenu.evaluate((element) => Object.keys(element).some((key) => key.startsWith("__reactProps"))), { timeout: 90_000 }).toBe(true);
    await accountMenu.click();
    const dialogPromise = page.waitForEvent("dialog");
    // The confirm blocks the page, so the click is not awaited until the prompt is answered.
    const signOutClick = page.locator("#account-menu").getByRole("button", { name: "Sign out" }).click();
    const dialog = await dialogPromise;
    expect(dialog.message()).toBe("Discard your unsaved changes and continue?");
    await dialog.dismiss();
    await signOutClick;

    await expect(page).toHaveURL(/create=account/);
    await expect(accountName).toHaveValue("Draft account");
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
});
