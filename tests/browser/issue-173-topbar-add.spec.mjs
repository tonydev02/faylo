import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";

// #173: the top bar's Add transaction is quiet chrome; a page's own add action is the filled one. Avatar and search field
// radius, the loading top bar keeps its controls inert, and Alt+N follows the Add link. Synthetic pages only; nothing is saved.
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const SHOTS = path.join(os.homedir(), ".cache", "faylo-redesign-notes", "173-shots");
const FOREST = "rgb(23, 74, 57)";
const SURFACE = "rgb(23, 23, 23)";
const RAISED = "rgb(32, 32, 32)";
const CHROME = { r: 15, g: 15, b: 16 };
const INK = "rgb(241, 243, 242)";
const MINT = "rgb(128, 199, 162)";
const MUTED = "rgb(163, 170, 166)";
const STONE = "rgb(104, 116, 110)";
const SEARCH_BORDER = "rgb(41, 41, 41)";

function parseColour(value) {
  const parts = value.match(/[\d.]+/g).map(Number);
  return { r: parts[0], g: parts[1], b: parts[2], a: parts.length > 3 ? parts[3] : 1 };
}

// Alpha-composites a colour over an opaque backdrop, then returns the WCAG contrast ratio against that backdrop.
function over(colour, backdrop) {
  return { r: colour.a * colour.r + (1 - colour.a) * backdrop.r, g: colour.a * colour.g + (1 - colour.a) * backdrop.g, b: colour.a * colour.b + (1 - colour.a) * backdrop.b };
}
function luminance({ r, g, b }) {
  const channel = (value) => {
    const scaled = value / 255;
    return scaled <= 0.03928 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}
function contrast(first, second) {
  const [lighter, darker] = [luminance(first), luminance(second)].sort((a, b) => b - a);
  return (lighter + 0.05) / (darker + 0.05);
}
// A border is painted over the element's own background, so the edge is composited over that fill before it meets the chrome.
function edgeContrast(edgeValue, fill, backdrop = CHROME) {
  return contrast(over(parseColour(edgeValue), parseColour(fill)), backdrop);
}

async function styleOf(locator) {
  return locator.evaluate((element) => {
    const style = getComputedStyle(element);
    const box = element.getBoundingClientRect();
    return {
      background: style.backgroundColor,
      color: style.color,
      border: style.borderTopColor,
      borderWidth: style.borderTopWidth,
      radius: style.borderTopLeftRadius,
      // Tailwind v4 writes translate-y-px to the individual `translate` property; `transform` stays none.
      translate: style.translate,
      outlineStyle: style.outlineStyle,
      outlineColor: style.outlineColor,
      outlineWidth: style.outlineWidth,
      outlineOffset: style.outlineOffset,
      width: Math.round(box.width * 10) / 10,
      height: Math.round(box.height * 10) / 10,
    };
  });
}

function topBarAdd(page) {
  return page.locator("header.app-header").getByRole("link", { name: "Add transaction", exact: true });
}

function avatar(page) {
  return page.locator("header.app-header").getByRole("button", { name: "Account menu", exact: true });
}

// The in-panel empty-list add (.cat-empty-add) is also forest, but it sits in the list, not at the page top (#173 rule).
const PAGE_TOP_FILLED = "main .page-add-button--filled:not(.cat-empty-add)";

function searchInput(page) {
  return page.locator("#header-search-input");
}

// The Add link's click handler and its Alt+N listener attach when React hydrates the page, so tests that act on the page
// wait for that first. The header search input is a client component: React has attached its props once hydrated.
async function waitForHydration(page) {
  await page.waitForFunction(() => {
    const input = document.querySelector("#header-search-input");
    return Boolean(input) && Object.keys(input).some((key) => key.startsWith("__reactProps"));
  });
}

// Holds the client navigation (not the prefetch) until release() runs, so the pending and loading states stay on screen.
async function holdNavigation(page, pathname) {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  await page.route((url) => url.pathname === pathname, async (route) => {
    const headers = route.request().headers();
    if (headers.rsc !== "1" || headers["next-router-prefetch"]) return route.continue();
    await gate;
    return route.continue();
  });
  return release;
}

test.describe("top bar Add and the page's own add action", () => {
  test.use({ viewport: DESKTOP });

  test("Categories and Accounts have one filled forest action in the page header; Transactions and Dashboard have none", async ({ page }) => {
    for (const pathname of ["/categories", "/accounts"]) {
      await page.goto(pathname);
      const filled = page.locator(PAGE_TOP_FILLED);
      await expect(filled).toHaveCount(1);
      await expect(filled).toHaveCSS("background-color", FOREST);
      const forestActions = await page.evaluate((forest) => [...document.querySelectorAll("a, button")]
        .filter((element) => !element.matches(".cat-empty-add") && getComputedStyle(element).backgroundColor === forest).length, FOREST);
      assert.equal(forestActions, 1, `${pathname}: forest-filled controls at the page top`);
      await expect(topBarAdd(page)).toHaveCSS("background-color", SURFACE);
    }
    for (const pathname of ["/transactions", "/"]) {
      await page.goto(pathname);
      await expect(page.locator(PAGE_TOP_FILLED)).toHaveCount(0);
      const forestActions = await page.evaluate((forest) => [...document.querySelectorAll("a, button")]
        .filter((element) => !element.matches(".cat-empty-add") && getComputedStyle(element).backgroundColor === forest).length, FOREST);
      assert.equal(forestActions, 0, `${pathname}: forest-filled controls at the page top`);
      await expect(topBarAdd(page)).toHaveCSS("background-color", SURFACE);
    }
  });

  test("Accounts' Add account is filled forest with ink text and a 30% mint edge", async ({ page }) => {
    await page.goto("/accounts");
    const add = page.getByRole("link", { name: "Add account", exact: true });
    await expect(add).toHaveCSS("background-color", FOREST);
    await expect(add).toHaveCSS("color", INK);
    await expect(add).toHaveCSS("border-top-color", "rgba(128, 199, 162, 0.3)");
    await expect(add).toHaveCSS("border-top-width", "1px");
    await expect(add).toHaveCSS("border-top-left-radius", "10px");
    await expect(add).toHaveCSS("height", "44px");
    assert.ok(contrast(parseColour(INK), parseColour(FOREST)) >= 4.5, "label on forest is at least 4.5:1");
  });

  test("the top bar's Add transaction is quiet: surface fill, 0.48 mint edge (3.24:1), ink label, 44px, 10px radius", async ({ page }) => {
    await page.goto("/categories");
    // The loading screen has the same controls; measure the page's own (#219).
    await expect(page.getByRole("heading", { name: "Categories", exact: true })).toBeVisible();
    await expect(page.locator("[data-loading-shape]")).toHaveCount(0);
    const add = topBarAdd(page);
    await expect(add).toBeVisible();
    const style = await styleOf(add);
    assert.equal(style.background, SURFACE);
    assert.equal(style.color, INK);
    assert.equal(style.border, "rgba(128, 199, 162, 0.48)");
    assert.equal(style.borderWidth, "1px");
    assert.equal(style.radius, "10px");
    assert.equal(style.height, 44);
    assert.ok(edgeContrast(style.border, SURFACE) >= 3, `edge against the chrome is at least 3:1, got ${edgeContrast(style.border, SURFACE).toFixed(2)}`);
    assert.ok(contrast(parseColour(INK), parseColour(SURFACE)) >= 4.5, "label is at least 4.5:1");
    await expect(add.locator("svg")).toHaveCSS("color", MINT);
    await expect(add).toHaveAccessibleName("Add transaction");
    await expect(add).toHaveAttribute("aria-keyshortcuts", "Alt+N");
  });

  test("hover uses the raised fill and a stronger mint edge; pressed moves the control down 1px and keeps the surface fill", async ({ page }) => {
    await page.goto("/categories");
    // The loading screen has the same controls; measure the page's own (#219).
    await expect(page.getByRole("heading", { name: "Categories", exact: true })).toBeVisible();
    await expect(page.locator("[data-loading-shape]")).toHaveCount(0);
    const add = topBarAdd(page);
    await add.hover();
    await expect(add).toHaveCSS("background-color", RAISED);
    await expect(add).toHaveCSS("border-top-color", "rgba(128, 199, 162, 0.65)");
    const hovered = await styleOf(add);
    assert.ok(edgeContrast(hovered.border, RAISED) >= 5, `hover edge is at least 5:1 against the chrome, got ${edgeContrast(hovered.border, RAISED).toFixed(2)}`);

    const box = await add.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await expect(add).toHaveCSS("background-color", SURFACE);
    await expect(add).toHaveCSS("border-top-color", "rgba(128, 199, 162, 0.48)");
    await expect.poll(async () => (await styleOf(add)).translate).toBe("0px 1px");
    await page.mouse.up();
  });

  test("keyboard focus shows the global 2px mint ring with a 3px offset", async ({ page }) => {
    await page.goto("/categories");
    const add = topBarAdd(page);
    for (let presses = 0; presses < 40; presses += 1) {
      if (await add.evaluate((element) => element === document.activeElement)) break;
      await page.keyboard.press("Tab");
    }
    await expect(add).toBeFocused();
    await expect(add).toHaveCSS("outline-style", "solid");
    await expect(add).toHaveCSS("outline-color", MINT);
    await expect(add).toHaveCSS("outline-width", "2px");
    await expect(add).toHaveCSS("outline-offset", "3px");
  });

  test("the avatar is neutral and 44px: surface fill, stone edge (3.93:1), muted icon that turns ink on hover", async ({ page }) => {
    await page.goto("/categories");
    // The loading screen has the same controls; measure the page's own (#219).
    await expect(page.getByRole("heading", { name: "Categories", exact: true })).toBeVisible();
    await expect(page.locator("[data-loading-shape]")).toHaveCount(0);
    const button = avatar(page);
    const style = await styleOf(button);
    assert.equal(style.background, SURFACE);
    assert.equal(style.border, STONE);
    assert.equal(style.width, 44);
    assert.equal(style.height, 44);
    assert.ok(edgeContrast(style.border, SURFACE) >= 3, "stone edge is at least 3:1 against the chrome");
    await expect(button.locator("svg")).toHaveCSS("color", MUTED);
    await button.hover();
    await expect(button.locator("svg")).toHaveCSS("color", INK);
    // Pressed moves the avatar 1px down, as in the mockup. Releasing the press opens the menu, so Escape closes it again.
    const box = await button.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await expect(button).toHaveCSS("translate", "0px 1px");
    await page.mouse.up();
    await page.keyboard.press("Escape");
  });

  test("the search field keeps its border colour and takes a 10px radius, 44px tall", async ({ page }) => {
    await page.goto("/categories");
    const field = searchInput(page).locator("xpath=..");
    await expect(field).toHaveCSS("border-top-left-radius", "10px");
    await expect(field).toHaveCSS("border-top-color", SEARCH_BORDER);
    await expect(field).toHaveCSS("height", "44px");
  });

  test("the Add link shows a static pending ring while its route loads, without moving the layout", async ({ page }) => {
    await page.goto("/categories");
    await waitForHydration(page);
    const add = topBarAdd(page);
    await expect(add).toBeVisible();
    const before = await add.boundingBox();
    const release = await holdNavigation(page, "/transactions/new");
    try {
      await add.click();
      const ring = add.locator("span.rounded-full");
      await expect(ring).toHaveCount(1);
      await expect(ring).toHaveCSS("border-top-color", MINT);
      await expect(ring).toHaveCSS("border-right-color", "rgba(0, 0, 0, 0)");
      await expect(add.locator("svg")).toHaveCount(0);
      const during = await add.boundingBox();
      assert.deepEqual([during.x, during.y, during.width, during.height], [before.x, before.y, before.width, before.height], "no layout shift while pending");
    } finally {
      release();
    }
    await expect(page).toHaveURL(/\/transactions\?create=expense$/);
  });

  test("while a route's loading fallback shows, the top bar keeps Add transaction and the avatar, inert, with no duplicate ids", async ({ page }) => {
    // The fallback is what the server streams first. Dev does not show loading.tsx for a held client navigation, so the
    // real document is fetched and cut before the resolved page content (the hidden S: segment). The browser renders the
    // server's own fallback, which is the loading shell, with its controls.
    await page.route((url) => url.pathname === "/accounts", async (route) => {
      if (route.request().resourceType() !== "document") return route.continue();
      const html = await (await route.fetch()).text();
      const cut = html.indexOf('<div hidden id="S:');
      assert.ok(cut > 0, "the streamed document has a resolved Suspense segment to cut before");
      return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: html.slice(0, cut) });
    });
    await page.goto("/accounts", { waitUntil: "domcontentloaded" });
    const loadingBar = page.locator("header.app-header");
    await expect(loadingBar).toHaveCount(1);
    const loadingAdd = loadingBar.getByRole("link", { name: "Add transaction", exact: true });
    await expect(loadingAdd).toBeVisible();
    await expect(loadingAdd).toHaveAttribute("aria-disabled", "true");
    await expect(loadingAdd).not.toHaveAttribute("href", /.*/);
    await expect(loadingAdd).toHaveCSS("background-color", SURFACE);
    const loadingAvatar = loadingBar.getByRole("button", { name: "Account menu", exact: true });
    await expect(loadingAvatar).toBeDisabled();
    await expect(loadingAvatar).not.toHaveAttribute("aria-controls", /.*/);
    await expect(loadingAvatar).not.toHaveAttribute("aria-expanded", /.*/);
    await expect(loadingAvatar.locator("svg")).toHaveCSS("color", MUTED);
    const style = await styleOf(loadingAvatar);
    assert.equal(style.width, 44);
    assert.equal(style.height, 44);
    const duplicateIds = await page.evaluate(() => {
      const seen = new Map();
      for (const element of document.querySelectorAll("[id]")) seen.set(element.id, (seen.get(element.id) ?? 0) + 1);
      return [...seen].filter(([, count]) => count > 1).map(([id]) => id);
    });
    assert.deepEqual(duplicateIds, [], "no duplicate ids in the document");
    await expect(page.locator("#header-search-input")).toHaveCount(0);
    await expect(page.locator("#account-menu")).toHaveCount(0);
    await expect(page.locator("#main-content")).toHaveCount(0);
    await expect(page.locator(".skip-link")).toHaveCount(0);
    await expect(page.getByRole("status").filter({ hasText: "Loading accounts" })).toHaveCount(1);
    await page.unroute((url) => url.pathname === "/accounts");
  });

  test("Alt+N opens Add transaction through the same link; it does nothing in a field, with other modifiers, or while a dialog is open", async ({ page }) => {
    await page.goto("/categories");
    await waitForHydration(page);
    await expect(topBarAdd(page)).toBeVisible();

    await page.locator("h1").first().click();
    await page.keyboard.press("Control+Alt+N");
    await page.keyboard.press("Shift+Alt+N");
    await page.keyboard.press("Meta+Alt+N");
    await page.waitForTimeout(300);
    await expect(page).toHaveURL(/\/categories$/);

    await searchInput(page).focus();
    await page.keyboard.press("Alt+N");
    await page.waitForTimeout(300);
    await expect(page).toHaveURL(/\/categories$/);
    await expect(searchInput(page)).toHaveValue("");

    await page.locator("h1").first().click();
    await page.keyboard.press("Alt+N");
    await expect(page).toHaveURL(/\/transactions\?create=expense$/);
  });

  test("Alt+N does nothing while a drawer or sheet is open", async ({ page }) => {
    await page.goto("/categories");
    await waitForHydration(page);
    await page.locator(PAGE_TOP_FILLED).click();
    const dialog = page.getByRole("dialog", { name: "Add category", exact: true });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("heading", { name: "Add category", exact: true }).focus();
    await page.keyboard.press("Alt+N");
    await page.waitForTimeout(300);
    await expect(page).not.toHaveURL(/\/transactions/);
    await expect(dialog).toBeVisible();
  });

  // The account drawer is a modal dialog, and the shortcut is ignored while a dialog is open (add-shortcut.ts, #173). So
  // Alt+N inside a dirty drawer does nothing: no prompt, no navigation, and the draft stays (#136).
  test("Alt+N is ignored while the account drawer is open: no prompt, no navigation, the draft stays", async ({ page }) => {
    await page.goto("/accounts?create=account");
    await waitForHydration(page);
    const accountName = page.getByLabel("Account name");
    await expect(accountName).toBeVisible();
    await accountName.fill("Draft account");

    const prompts = [];
    const onDialog = (dialog) => {
      prompts.push(dialog.message());
      void dialog.dismiss();
    };
    page.on("dialog", onDialog);
    await page.keyboard.press("Alt+N");
    page.off("dialog", onDialog);
    await expect(page.getByRole("dialog")).toBeVisible();
    await expect(page).toHaveURL(/\/accounts\?create=account$/);
    await expect(accountName).toHaveValue("Draft account");
    assert.deepEqual(prompts, []);
  });

  test("screenshots of the four page tops and the states go to the local notes folder", async ({ page }) => {
    mkdirSync(SHOTS, { recursive: true });
    const pages = [["categories", "/categories"], ["accounts", "/accounts"], ["transactions", "/transactions"], ["dashboard", "/"]];
    for (const [viewportName, viewport] of [["1440x900", DESKTOP], ["390x844", PHONE]]) {
      await page.setViewportSize(viewport);
      for (const [name, pathname] of pages) {
        await page.goto(pathname);
        // While the page streams, the fallback is shown and the real page sits hidden; wait until the page's own <main> shows.
        await expect(page.locator("#main-content")).toBeVisible();
        await expect(topBarAdd(page)).toBeVisible();
        await page.screenshot({ path: path.join(SHOTS, `${name}-${viewportName}.png`) });
      }
      await page.goto("/categories");
      await topBarAdd(page).hover();
      await page.screenshot({ path: path.join(SHOTS, `state-hover-${viewportName}.png`), clip: { x: 0, y: 0, width: viewport.width, height: 70 } });
      const release = await holdNavigation(page, "/transactions/new");
      try {
        await topBarAdd(page).click();
        await expect(topBarAdd(page).locator("span.rounded-full")).toHaveCount(1);
        await page.screenshot({ path: path.join(SHOTS, `state-pending-${viewportName}.png`), clip: { x: 0, y: 0, width: viewport.width, height: 70 } });
      } finally {
        release();
      }
      await expect(page).toHaveURL(/\/transactions\?create=expense$/);
      await page.goto("/categories");
    }
    // The loading fallback, as the streamed document shows it (see the loading test above).
    await page.setViewportSize(DESKTOP);
    await page.route((url) => url.pathname === "/accounts", async (route) => {
      if (route.request().resourceType() !== "document") return route.continue();
      const html = await (await route.fetch()).text();
      return route.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: html.slice(0, html.indexOf('<div hidden id="S:')) });
    });
    await page.goto("/accounts", { waitUntil: "domcontentloaded" });
    await expect(page.locator("header.app-header")).toHaveCount(1);
    await page.screenshot({ path: path.join(SHOTS, "state-loading-1440x900.png") });
    await page.unroute((url) => url.pathname === "/accounts");
  });
});

test.describe("phone top bar", () => {
  test.use({ viewport: PHONE });

  test("Add stays in the same style on phone, 44px, with the label Add; the avatar is 44px", async ({ page }) => {
    await page.goto("/categories");
    // The loading screen has the same controls; measure the page's own (#219).
    await expect(page.getByRole("heading", { name: "Categories", exact: true })).toBeVisible();
    await expect(page.locator("[data-loading-shape]")).toHaveCount(0);
    const add = topBarAdd(page);
    await expect(add).toBeVisible();
    await expect(add).toContainText("Add");
    await expect(add).toHaveCSS("background-color", SURFACE);
    await expect(add).toHaveCSS("border-top-color", "rgba(128, 199, 162, 0.48)");
    const style = await styleOf(add);
    assert.equal(style.height, 44);
    const avatarStyle = await styleOf(avatar(page));
    assert.equal(avatarStyle.width, 44);
    assert.equal(avatarStyle.height, 44);
    const search = await styleOf(page.getByRole("button", { name: "Search transactions" }));
    assert.equal(search.height, 44);
    await expect(page.getByRole("button", { name: "Search transactions" })).toHaveCSS("border-top-left-radius", "10px");
  });
});
