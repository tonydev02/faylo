import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { APP_ORIGIN } from "./constants.mjs";
import { freshContext, waitForReact } from "./session.mjs";

// Issue #241: the avatar menu opens before the page is interactive and without scripts. The browser opens it itself; the
// page takes it over once React is there. Synthetic owner only; nothing is seeded.
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const SHOT_DIR = process.env.FAYLO_241_SHOTS ?? "";
const NATIVE_DIR = process.env.FAYLO_241_NATIVE_SHOTS ?? "";

const avatar = (page) => page.getByRole("button", { name: "Account menu", exact: true, disabled: false });
const menuOf = (page) => page.locator("#account-menu");
const nativelyOpen = (menu) => menu.evaluate((element) => element.matches(":popover-open"));

// Only the scripts wait; the styles live under the same path and must load.
async function holdScripts(page) {
  let release;
  const released = new Promise((resolve) => { release = resolve; });
  await page.route("**/_next/static/**", async (route) => {
    if (route.request().resourceType() === "script") await released;
    await route.continue();
  });
  return release;
}

const isHydrated = (locator) => locator.evaluate((element) => Object.keys(element).some((key) => key.startsWith("__reactProps")));

// What the owner sees of the menu: its box and its computed look.
async function lookOf(menu) {
  const box = await menu.boundingBox();
  assert.ok(box, "the menu is on screen");
  const style = await menu.evaluate((element) => {
    const read = (node, names) => Object.fromEntries(names.map((name) => [name, getComputedStyle(node).getPropertyValue(name)]));
    return {
      menu: read(element, ["background-color", "border-top-color", "border-top-width", "border-top-style", "border-top-left-radius", "padding-top", "padding-left", "box-shadow", "overflow-x", "color", "font-size", "line-height"]),
      items: [...element.querySelectorAll("a, button")].map((node) => read(node, ["color", "font-size", "font-weight", "line-height", "height", "width", "padding-left", "background-color"])),
    };
  });
  return { box, style };
}

function sameBox(actual, expected, label) {
  for (const side of ["x", "y", "width", "height"]) {
    assert.ok(Math.abs(actual[side] - expected[side]) <= 0.5, `${label}: ${side} is ${actual[side]}, expected ${expected[side]}`);
  }
}

for (const viewport of [DESKTOP, PHONE]) {
  test.describe(`avatar menu at ${viewport.width}`, () => {
    test.use({ viewport });

    test("before the page is interactive it opens, closes on a second press, Escape and an outside press, and is taken over with its focus", async ({ page }) => {
      const release = await holdScripts(page);
      const button = avatar(page);
      const menu = menuOf(page);
      const settings = menu.getByRole("link", { name: "Settings", exact: true });
      let before;
      try {
        await page.goto("/", { waitUntil: "commit" });
        await expect(button).toBeVisible();
        await button.click();
        await expect(menu).toBeVisible();
        expect(await isHydrated(button), "the page is not interactive yet").toBe(false);
        await expect(button).toHaveAttribute("popovertarget", "account-menu");
        // The browser reports the state of a popover button itself.
        await expect(button).not.toHaveAttribute("aria-expanded", /.*/);
        await button.click();
        await expect(menu).toBeHidden();
        await button.click();
        await expect(menu).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(menu).toBeHidden();
        await expect(button).toBeFocused();
        await button.click();
        await expect(menu).toBeVisible();
        const header = await page.locator(".app-header").boundingBox();
        // The empty padding under the header, left of the menu.
        await page.mouse.click(header.x + 20, header.y + header.height + 10);
        await expect(menu).toBeHidden();
        await button.click();
        await expect(menu).toBeVisible();
        await page.keyboard.press("Tab");
        await expect(settings).toBeFocused();
        before = await lookOf(menu);
      } finally {
        release();
      }
      await expect(button).toHaveAttribute("aria-expanded", "true", { timeout: 90_000 });
      await expect(button).not.toHaveAttribute("popovertarget", /.*/);
      await expect(menu).not.toHaveAttribute("popover", /.*/);
      await expect(menu).toBeVisible();
      expect(await nativelyOpen(menu)).toBe(false);
      await expect(settings).toBeFocused();
      const after = await lookOf(menu);
      sameBox(after.box, before.box, "the menu does not move when the page takes it over");
      assert.deepEqual(after.style, before.style);
      await page.keyboard.press("Escape");
      await expect(menu).toHaveCount(0);
      await expect(button).toBeFocused();
      await expect(button).toHaveAttribute("aria-expanded", "false");
      // One press opens and one press closes: the browser and the page never both handle a press.
      await button.click();
      await expect(menu).toBeVisible();
      await expect(button).toHaveAttribute("aria-expanded", "true");
      await button.click();
      await expect(menu).toHaveCount(0);
      await expect(button).toHaveAttribute("aria-expanded", "false");
    });

    test("a menu that was not opened leaves the document once the page is interactive", async ({ page }) => {
      await page.goto("/");
      await waitForReact(avatar(page));
      await expect(avatar(page)).toHaveAttribute("aria-expanded", "false");
      await expect(menuOf(page)).toHaveCount(0);
      // A page reached by a link inside the app starts in the same state.
      await page.getByRole("navigation", { name: /primary navigation/i }).getByRole("link", { name: "Accounts", exact: true }).click();
      await expect(page).toHaveURL(/\/accounts$/);
      await expect(page.getByRole("heading", { level: 1, name: "Accounts", exact: true })).toBeVisible();
      await expect(menuOf(page)).toHaveCount(0);
      await avatar(page).click();
      await expect(menuOf(page).getByRole("link", { name: "Settings", exact: true })).toBeVisible();
    });

    test("without scripts it opens, Settings opens its page, and Sign out signs out", async ({ browser }) => {
      const context = await freshContext(browser, { viewport, javaScriptEnabled: false });
      try {
        const page = await context.newPage();
        await page.goto("/");
        await avatar(page).click();
        await expect(menuOf(page)).toBeVisible();
        await menuOf(page).getByRole("link", { name: "Settings", exact: true }).click();
        await expect(page).toHaveURL(/\/settings$/);
        await expect(page.getByRole("heading", { level: 1, name: "Settings", exact: true })).toBeVisible();
        await avatar(page).click();
        await expect(menuOf(page)).toBeVisible();
        await menuOf(page).getByRole("button", { name: "Sign out", exact: true }).click();
        await expect(page).toHaveURL(/\/login\?signed-out=1$/);
        await page.goto("/settings");
        await expect(page).toHaveURL(/\/login\?error=session$/);
      } finally {
        await context.close();
      }
    });
  });
}

// The browser's own popover is placed by fixed offsets. They must match the menu's place at every header layout.
const PLACES = [
  ["/", 1440, 900, "expanded"],
  ["/", 1440, 900, "collapsed"],
  ["/", 1920, 1000, "expanded"],
  ["/", 1920, 1000, "collapsed"],
  ["/transactions", 1920, 1000, "expanded"],
  ["/", 1024, 800, "expanded"],
  ["/", 768, 900, "expanded"],
  ["/", 640, 900, "expanded"],
  ["/", 390, 844, "expanded"],
  // A larger text size in the browser: the header grows with it.
  ["/", 1440, 900, "expanded", 20],
  ["/", 390, 844, "expanded", 20],
];
for (const [url, width, height, sidebar, textSize = 16] of PLACES) {
  test(`the menu has one place before and after the page is interactive: ${url} at ${width}, sidebar ${sidebar}, text ${textSize}px`, async ({ page, context }) => {
    await context.addCookies([{ name: "faylo-sidebar", value: sidebar, url: APP_ORIGIN }]);
    await page.setViewportSize({ width, height });
    const release = await holdScripts(page);
    let before;
    try {
      await page.goto(url, { waitUntil: "commit" });
      await expect(avatar(page)).toBeVisible();
      if (textSize !== 16) await page.addStyleTag({ content: `html { font-size: ${textSize}px !important; }` });
      await avatar(page).click();
      await expect(menuOf(page)).toBeVisible();
      expect(await nativelyOpen(menuOf(page))).toBe(true);
      before = await menuOf(page).boundingBox();
    } finally {
      release();
    }
    await expect(avatar(page)).toHaveAttribute("aria-expanded", "true", { timeout: 90_000 });
    sameBox(await menuOf(page).boundingBox(), before, `${url} at ${width}`);
  });
}

async function shoot(page, dir, name) {
  await mkdir(dir, { recursive: true });
  await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
  const { width, height } = page.viewportSize();
  await page.screenshot({ path: path.join(dir, `${name}-${width}x${height}.png`), caret: "initial" });
}

test("shots of #241, saved to FAYLO_241_SHOTS", async ({ page }) => {
  test.skip(!SHOT_DIR, "the shots are taken on request (FAYLO_241_SHOTS)");
  for (const viewport of [DESKTOP, PHONE]) {
    await page.setViewportSize(viewport);
    await page.goto("/");
    await waitForReact(avatar(page));
    await page.evaluate(() => document.fonts.ready);
    await shoot(page, SHOT_DIR, "menu-closed");
    await avatar(page).click();
    await expect(menuOf(page)).toBeVisible();
    // The button's colour change on hover takes 150ms.
    await avatar(page).evaluate((element) => Promise.all(element.getAnimations({ subtree: true }).map((animation) => animation.finished)));
    await shoot(page, SHOT_DIR, "menu-open");
  }
});

test("shots of the menu opened by the browser, saved to FAYLO_241_NATIVE_SHOTS", async ({ browser }) => {
  test.skip(!NATIVE_DIR, "the shots are taken on request (FAYLO_241_NATIVE_SHOTS)");
  for (const viewport of [DESKTOP, PHONE]) {
    const context = await freshContext(browser, { viewport });
    const page = await context.newPage();
    const release = await holdScripts(page);
    try {
      await page.goto("/", { waitUntil: "commit" });
      await avatar(page).click();
      await expect(menuOf(page)).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      await avatar(page).evaluate((element) => Promise.all(element.getAnimations({ subtree: true }).map((animation) => animation.finished)));
      await shoot(page, NATIVE_DIR, "menu-open");
    } finally {
      release();
    }
    await context.close();
  }
});
