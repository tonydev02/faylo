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
    await expect(sidebar.getByRole("link", { name: "Transactions", exact: true })).toHaveAttribute("aria-current", "page");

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
      await page.keyboard.press("Meta+k");
      await expect(page.locator("#header-search-input")).toBeFocused({ timeout: 1000 });
    }).toPass();

    await page.getByRole("button", { name: "Account menu" }).click();
    const menu = page.locator("#account-menu");
    await expect(menu.getByRole("button", { name: "Sign out" })).toBeVisible();
    await menu.getByRole("link", { name: "Settings" }).click();
    await expect(page).toHaveURL(/\/settings$/);

    expect(googleRequests).toEqual([]);
  });
});

test.describe("phone shell", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("search opens from an icon, Settings stays in the avatar menu, and the page does not scroll sideways", async ({ page }) => {
    await page.goto("/transactions");
    const searchButton = page.getByRole("button", { name: "Search transactions" });
    await expect(searchButton).toBeVisible();
    await expect(searchButton).toHaveAttribute("aria-expanded", "false");
    await searchButton.click();
    await expect(page.locator("#header-search-input")).toBeFocused();
    await expect(searchButton).toHaveAttribute("aria-expanded", "true");
    await page.keyboard.press("Escape");
    await expect(page.locator("#header-search-input")).toBeHidden();

    await expect(page.getByRole("navigation", { name: "Mobile primary navigation" })).toBeVisible();
    await page.getByRole("button", { name: "Account menu" }).click();
    await expect(page.locator("#account-menu").getByRole("link", { name: "Settings" })).toBeVisible();

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(overflow <= 0, `no horizontal scroll at 390px (overflow ${overflow}px)`);
  });
});
