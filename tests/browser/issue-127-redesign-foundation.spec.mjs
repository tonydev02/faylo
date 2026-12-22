import assert from "node:assert/strict";
import { expect, test } from "@playwright/test";

// #127: the shared drawer, bottom sheet and disclosure (mounted on the browser-test-only /test-foundation page),
// the top-bar Add transaction and the forest outline page-header Add button.
const FOUNDATION_PATH = "/test-foundation";
const FOREST_RGB = "rgb(23, 74, 57)";

function defineFoundationSuite(name, viewport) {
  test.describe(`foundation at ${name} ${viewport.width}x${viewport.height}`, () => {
    test.use({ viewport });

    test("Add transaction is always in the top bar, and a page header Add is a forest outline", async ({ page }) => {
      await page.goto("/categories");
      const topBarAdd = page.locator(".app-header").getByRole("link", { name: "Add transaction", exact: true });
      await expect(topBarAdd).toBeVisible();
      await expect(topBarAdd).toHaveCSS("background-color", FOREST_RGB);

      const pageAdd = page.locator(".page-add-button");
      await expect(pageAdd).toHaveCount(1);
      await expect(pageAdd).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
      await expect(pageAdd).toHaveCSS("border-top-color", FOREST_RGB);
    });

    test("drawer has dialog semantics, traps Tab and Shift+Tab, locks scroll, and Escape returns focus to the opener", async ({ page }) => {
      await page.goto(FOUNDATION_PATH);
      const opener = page.getByRole("button", { name: "Open drawer", exact: true });
      await opener.click();

      const dialog = page.getByRole("dialog", { name: "Drawer check", exact: true });
      await expect(dialog).toBeVisible();
      await expect(dialog).toHaveAttribute("aria-modal", "true");
      await expect(dialog.getByRole("heading", { name: "Drawer check", exact: true })).toBeFocused();
      const overflow = await page.evaluate(() => getComputedStyle(document.documentElement).overflow);
      assert.equal(overflow, "hidden", "the page behind the drawer does not scroll");

      const close = dialog.getByRole("button", { name: "Close", exact: true });
      const first = dialog.getByRole("button", { name: "First action", exact: true });
      const last = dialog.getByRole("button", { name: "Last action", exact: true });
      await page.keyboard.press("Tab");
      await expect(close).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(first).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(last).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(close).toBeFocused();
      await page.keyboard.press("Shift+Tab");
      await expect(last).toBeFocused();
      await page.keyboard.press("Shift+Tab");
      await expect(first).toBeFocused();

      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await expect(opener).toBeFocused();
      const restoredOverflow = await page.evaluate(() => getComputedStyle(document.documentElement).overflow);
      assert.notEqual(restoredOverflow, "hidden", "scroll is released when the drawer closes");
    });

    test("a click on the scrim closes the drawer, and the close button closes it too", async ({ page }) => {
      await page.goto(FOUNDATION_PATH);
      const opener = page.getByRole("button", { name: "Open drawer", exact: true });
      await opener.click();
      const dialog = page.getByRole("dialog", { name: "Drawer check", exact: true });
      await expect(dialog).toBeVisible();
      // The scrim is the strip outside the drawer: left of it on desktop, above the sheet on a phone.
      const scrimPoint = viewport.width > 700 ? { x: 60, y: 450 } : { x: Math.round(viewport.width / 2), y: 40 };
      await page.mouse.click(scrimPoint.x, scrimPoint.y);
      await expect(dialog).toBeHidden();
      await expect(opener).toBeFocused();

      await opener.click();
      await expect(dialog).toBeVisible();
      await dialog.getByRole("button", { name: "Close", exact: true }).click();
      await expect(dialog).toBeHidden();
      await expect(opener).toBeFocused();
    });

    test("the drawer is a right drawer on desktop and a bottom sheet on phone", async ({ page }) => {
      await page.goto(FOUNDATION_PATH);
      await page.getByRole("button", { name: "Open drawer", exact: true }).click();
      const dialog = page.getByRole("dialog", { name: "Drawer check", exact: true });
      await expect(dialog).toBeVisible();
      // The drawer slides in over 180ms, so the box is read until the transform has settled.
      await expect(async () => {
        const box = await dialog.boundingBox();
        assert.ok(box, "the drawer has a box");
        if (viewport.width > 700) {
          assert.equal(Math.round(box.width), 440, "desktop drawer is 440px wide");
          assert.ok(Math.abs(box.x + box.width - viewport.width) < 1, "desktop drawer sits on the right edge");
          assert.equal(Math.round(box.height), viewport.height, "desktop drawer is full height");
        } else {
          assert.equal(Math.round(box.width), viewport.width, "phone sheet spans the width");
          assert.ok(Math.abs(box.y + box.height - viewport.height) < 1, "phone sheet sits on the bottom edge");
          assert.ok(box.y > 0, "phone sheet leaves a scrim above it");
        }
      }).toPass({ timeout: 5_000 });
    });

    test("disclosure is collapsed by default and toggles aria-expanded and its panel by mouse and keyboard", async ({ page }) => {
      await page.goto(FOUNDATION_PATH);
      const toggle = page.getByRole("button", { name: "Details", exact: true });
      await expect(toggle).toHaveAttribute("aria-expanded", "false");
      const panelId = await toggle.getAttribute("aria-controls");
      assert.ok(panelId, "the toggle names the panel it controls");
      const panel = page.locator(`[id="${panelId}"]`);
      await expect(panel).toBeHidden();

      await toggle.click();
      await expect(toggle).toHaveAttribute("aria-expanded", "true");
      await expect(panel).toBeVisible();

      await toggle.focus();
      await page.keyboard.press("Enter");
      await expect(toggle).toHaveAttribute("aria-expanded", "false");
      await expect(panel).toBeHidden();

      await page.keyboard.press("Space");
      await expect(toggle).toHaveAttribute("aria-expanded", "true");
      await expect(panel).toBeVisible();
    });
  });
}

defineFoundationSuite("desktop", { width: 1440, height: 900 });
defineFoundationSuite("phone", { width: 390, height: 844 });
