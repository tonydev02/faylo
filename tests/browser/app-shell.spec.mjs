import { expect, test } from "@playwright/test";

test("desktop navigation rail expands by keyboard and retains accessible labels", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");

  const layout = page.locator(".app-layout");
  const sidebar = page.getByRole("complementary", { name: "Workspace navigation" });
  const skipLink = page.getByRole("link", { name: "Skip to main content" });
  await page.keyboard.press("Tab");
  await expect(skipLink).toBeFocused();
  await expect(sidebar).toBeVisible();
  await expect(layout).toHaveAttribute("data-sidebar-expanded", "false");
  await expect(sidebar).toHaveCSS("width", "88px");

  const dashboardLink = sidebar.getByRole("link", { name: "Dashboard", exact: true });
  await expect(dashboardLink).toHaveAttribute("aria-current", "page");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(dashboardLink).toBeFocused();
  await expect(dashboardLink.locator(".app-sidebar-tooltip")).toBeVisible();

  const expand = page.getByRole("button", { name: "Expand navigation" });
  await expand.focus();
  await page.keyboard.press("Enter");
  const collapse = page.getByRole("button", { name: "Collapse navigation" });
  await expect(collapse).toHaveAttribute("aria-expanded", "true");
  await expect(layout).toHaveAttribute("data-sidebar-expanded", "true");
  await expect(sidebar).toHaveCSS("width", "204px");
  await expect(sidebar.getByRole("link", { name: "Transactions", exact: true })).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(sidebar).toBeHidden();
  await expect(page.getByRole("navigation", { name: "Mobile primary navigation" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Collapse navigation" })).toBeHidden();
});
