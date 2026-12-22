import assert from "node:assert/strict";
import { expect, test } from "@playwright/test";

// #127: the shared drawer, bottom sheet and disclosure (mounted on the browser-test-only /test-foundation page),
// the top-bar Add transaction and the forest outline page-header Add button.
const FOUNDATION_PATH = "/test-foundation";
const FOREST_RGB = "rgb(23, 74, 57)";

function defineFoundationSuite(name, viewport) {
  const isDesktop = viewport.width > 700;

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
      const field = dialog.getByRole("textbox", { name: "Draft name", exact: true });
      await page.keyboard.press("Tab");
      await expect(close).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(first).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(last).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(field).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(close).toBeFocused();
      await page.keyboard.press("Shift+Tab");
      await expect(field).toBeFocused();
      await page.keyboard.press("Shift+Tab");
      await expect(last).toBeFocused();
      await page.keyboard.press("Shift+Tab");
      await expect(first).toBeFocused();

      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await expect(opener).toBeFocused();
      // The parent resyncs one task after the dialog hides, so the lock is read with a poll.
      await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).overflow)).not.toBe("hidden");
    });

    test("opens from the keyboard: Enter on the opener, Escape closes it, and focus returns to the opener", async ({ page }) => {
      await page.goto(FOUNDATION_PATH);
      const opener = page.getByRole("button", { name: "Open drawer", exact: true });
      await opener.focus();
      await page.keyboard.press("Enter");
      const dialog = page.getByRole("dialog", { name: "Drawer check", exact: true });
      await expect(dialog).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await expect(opener).toBeFocused();
    });

    test("a click on the scrim closes the drawer, and the close button closes it too", async ({ page }) => {
      await page.goto(FOUNDATION_PATH);
      const opener = page.getByRole("button", { name: "Open drawer", exact: true });
      await opener.click();
      const dialog = page.getByRole("dialog", { name: "Drawer check", exact: true });
      await expect(dialog).toBeVisible();
      // The scrim is the strip outside the drawer: left of it on desktop, above the sheet on a phone.
      const scrimPoint = isDesktop ? { x: 60, y: 450 } : { x: Math.round(viewport.width / 2), y: 40 };
      await page.mouse.click(scrimPoint.x, scrimPoint.y);
      await expect(dialog).toBeHidden();
      await expect(opener).toBeFocused();

      await opener.click();
      await expect(dialog).toBeVisible();
      await dialog.getByRole("button", { name: "Close", exact: true }).click();
      await expect(dialog).toBeHidden();
      await expect(opener).toBeFocused();
    });

    test("a drag that starts in a field and ends on the scrim keeps the drawer and its draft open", async ({ page }) => {
      await page.goto(FOUNDATION_PATH);
      await page.getByRole("button", { name: "Open drawer", exact: true }).click();
      const dialog = page.getByRole("dialog", { name: "Drawer check", exact: true });
      await expect(dialog).toBeVisible();
      const field = dialog.getByRole("textbox", { name: "Draft name", exact: true });
      await field.fill("Half-written draft");
      const fieldBox = await field.boundingBox();
      assert.ok(fieldBox, "the field has a box");
      const scrimPoint = isDesktop ? { x: 60, y: 450 } : { x: Math.round(viewport.width / 2), y: 40 };
      await page.mouse.move(fieldBox.x + fieldBox.width / 2, fieldBox.y + fieldBox.height / 2);
      await page.mouse.down();
      await page.mouse.move(scrimPoint.x, scrimPoint.y, { steps: 5 });
      await page.mouse.up();
      await expect(dialog).toBeVisible();
      await expect(field).toHaveValue("Half-written draft");
    });

    test("a native close of the dialog closes the drawer in the page and releases the scroll lock", async ({ page }) => {
      await page.goto(FOUNDATION_PATH);
      const opener = page.getByRole("button", { name: "Open drawer", exact: true });
      await opener.click();
      const dialog = page.getByRole("dialog", { name: "Drawer check", exact: true });
      await expect(dialog).toBeVisible();
      await dialog.evaluate((element) => element.close());
      await expect(dialog).toBeHidden();
      await expect(opener).toBeFocused();
      await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).overflow), { message: "the scroll lock is released after a native close" }).not.toBe("hidden");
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
        if (isDesktop) {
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

    test("a form sheet is near full height on phone, and the default sheet is shorter", async ({ page }) => {
      await page.goto(FOUNDATION_PATH);
      const expectedHeight = (fraction) => Math.round(viewport.height * fraction);

      await page.getByRole("button", { name: "Open drawer", exact: true }).click();
      const drawer = page.getByRole("dialog", { name: "Drawer check", exact: true });
      await expect(drawer).toBeVisible();
      await expect(async () => {
        const box = await drawer.boundingBox();
        assert.ok(box, "the drawer has a box");
        if (isDesktop) assert.equal(Math.round(box.height), viewport.height, "desktop drawer is full height");
        else assert.ok(Math.abs(box.height - expectedHeight(0.85)) <= 2, `default sheet is 85% of the screen, got ${box.height}`);
      }).toPass({ timeout: 5_000 });
      await page.keyboard.press("Escape");
      await expect(drawer).toBeHidden();

      await page.getByRole("button", { name: "Open form sheet", exact: true }).click();
      const form = page.getByRole("dialog", { name: "Form check", exact: true });
      await expect(form).toBeVisible();
      await expect(async () => {
        const box = await form.boundingBox();
        assert.ok(box, "the form sheet has a box");
        if (isDesktop) assert.equal(Math.round(box.height), viewport.height, "desktop form drawer is full height");
        else assert.ok(Math.abs(box.height - expectedHeight(0.94)) <= 2, `form sheet is 94% of the screen, got ${box.height}`);
      }).toPass({ timeout: 5_000 });
    });

    test("disclosure is collapsed by default, sits in a level 4 heading, and toggles by mouse and keyboard", async ({ page }) => {
      await page.goto(FOUNDATION_PATH);
      const heading = page.getByRole("heading", { level: 4, name: "Details · 2", exact: true });
      await expect(heading).toBeVisible();
      const toggle = heading.getByRole("button", { name: "Details · 2", exact: true });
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
