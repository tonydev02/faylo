import { expect, test } from "@playwright/test";
import { APP_ORIGIN } from "./constants.mjs";
import { waitForHydration } from "./hydration.mjs";

// #162: the sidebar matches the approved mockup (artifacts/sidebar). Expanded 204px, collapsed 72px. The choice is
// remembered in a cookie that the server renders on first paint. A custom tooltip replaces native title tooltips.
// The sidebar shows from 1024px; the phone bottom navigation shows below it. Pages are synthetic; no data is created.
const COOKIE = "faylo-sidebar";
const DESKTOP = { width: 1440, height: 900 };
const WIDE = { width: 1920, height: 1000 };
const PHONE = { width: 390, height: 844 };
const CHIP_SAGE = "rgb(34, 43, 39)";
const MINT = "rgb(128, 199, 162)";
const MIST = "rgb(198, 203, 200)";
const RAISED = "rgb(32, 32, 32)";
const ITEMS = ["Dashboard", "Accounts", "Transactions", "Categories"];

function sidebar(page) {
  return page.locator("#app-sidebar");
}

function toggle(page) {
  return sidebar(page).locator('button[aria-controls="app-sidebar"]');
}

function item(page, label) {
  return sidebar(page).getByRole("link", { name: label, exact: true });
}

function tooltipOf(page, label) {
  return item(page, label).locator(".sidebar-tip");
}

function mobileNav(page) {
  return page.getByRole("navigation", { name: "Mobile primary navigation" });
}

async function widthOf(locator) {
  const box = await locator.boundingBox();
  return box ? Math.round(box.width) : null;
}

// Expanded and collapsed widths come from the same CSS, so a poll waits out the 150ms width transition.
async function expectRailWidth(page, width) {
  await expect.poll(() => widthOf(sidebar(page))).toBe(width);
}

// The Next.js dev indicator sits over the bottom-left corner in development and intercepts pointer clicks there,
// so the toggle is activated from the keyboard (as shell.spec.mjs does).
async function pressToggle(page) {
  await waitForHydration(toggle(page));
  await toggle(page).focus();
  await page.keyboard.press("Enter");
}

// Each view renders its own shell and the loading fallback renders one too, so while React streams a route there can
// be a second, hidden copy. Wait until one is left before reading it.
async function shellSettled(page) {
  await expect(page.locator(".app-sidebar")).toHaveCount(1);
}

async function gotoShell(page, path) {
  await page.goto(path);
  await shellSettled(page);
}

async function clearChoice(page) {
  await page.context().clearCookies({ name: COOKIE });
}

// A first visit starts expanded, so tests of the collapsed rail set the saved choice before loading the page.
async function chooseCollapsed(page) {
  await page.context().addCookies([{ name: COOKIE, value: "collapsed", url: APP_ORIGIN, sameSite: "Lax" }]);
}

async function savedChoice(page) {
  const cookie = (await page.context().cookies()).find((entry) => entry.name === COOKIE);
  return cookie?.value ?? null;
}

// Hit-testing ignores pointer-events:none, so enable it for one probe and restore it (as the mockup capture does).
async function isTopmostAtCentre(tooltip) {
  return tooltip.evaluate((node) => {
    const rect = node.getBoundingClientRect();
    node.style.pointerEvents = "auto";
    const top = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    node.style.pointerEvents = "";
    return Boolean(top && top.closest(".sidebar-tip") === node);
  });
}

test.describe("desktop sidebar", () => {
  test.use({ viewport: DESKTOP });

  test("the choice is remembered across reloads, the server renders it, and no hydration warning appears", async ({ page }) => {
    const messages = [];
    page.on("console", (message) => {
      if (message.type() === "error" || message.type() === "warning") messages.push(`${message.type()}: ${message.text()}`);
    });
    page.on("pageerror", (error) => messages.push(`pageerror: ${error.message}`));
    await clearChoice(page);

    // First visit: no cookie, expanded in the server's HTML and on screen (owner decision 2026-12-24).
    const serverRail = async (expanded, offset) => {
      const html = await (await page.request.get("/transactions")).text();
      expect(html).toMatch(new RegExp(`<aside[^>]*data-expanded="${expanded}"[^>]*id="app-sidebar"|<aside[^>]*id="app-sidebar"[^>]*data-expanded="${expanded}"`));
      expect(html).toContain(offset);
    };
    const offset = () => page.locator("#app-sidebar + div").evaluate((node) => getComputedStyle(node).paddingLeft);
    await serverRail(true, "lg:pl-[204px]");
    await gotoShell(page, "/transactions");
    await expect(toggle(page)).toHaveAttribute("aria-expanded", "true");
    await expectRailWidth(page, 204);
    expect(await savedChoice(page)).toBeNull();

    await pressToggle(page);
    await expect(toggle(page)).toHaveAttribute("aria-expanded", "false");
    await expectRailWidth(page, 72);
    await expect.poll(() => savedChoice(page)).toBe("collapsed");

    // The first paint of the next visit comes from the server too.
    await serverRail(false, "lg:pl-[72px]");
    await page.reload();
    await shellSettled(page);
    await expect(toggle(page)).toHaveAttribute("aria-expanded", "false");
    await expectRailWidth(page, 72);
    expect(await offset()).toBe("72px");

    await pressToggle(page);
    await expectRailWidth(page, 204);
    await expect.poll(() => savedChoice(page)).toBe("expanded");
    await page.reload();
    await shellSettled(page);
    await expect(toggle(page)).toHaveAttribute("aria-expanded", "true");
    await expectRailWidth(page, 204);
    expect(await offset()).toBe("204px");

    // A value that is not a choice counts as no choice.
    await page.context().addCookies([{ name: COOKIE, value: "nonsense", url: APP_ORIGIN, sameSite: "Lax" }]);
    await serverRail(true, "lg:pl-[204px]");
    await page.reload();
    await shellSettled(page);
    await expect(toggle(page)).toHaveAttribute("aria-expanded", "true");

    expect(messages).toEqual([]);
  });

  test("aria-current marks only the page being shown; the toggle exposes its name and aria-expanded", async ({ page }) => {
    await clearChoice(page);
    const pages = [
      ["/", "Dashboard"],
      ["/accounts", "Accounts"],
      ["/transactions", "Transactions"],
      ["/categories", "Categories"],
    ];
    for (const [path, active] of pages) {
      await gotoShell(page, path);
      for (const label of ITEMS) {
        if (label === active) await expect(item(page, label)).toHaveAttribute("aria-current", "page");
        else await expect(item(page, label)).not.toHaveAttribute("aria-current");
      }
      await expect(sidebar(page).locator('[aria-current="page"]')).toHaveCount(1);
    }

    await expect(toggle(page)).toHaveAttribute("aria-expanded", "true");
    await expect(toggle(page)).toHaveAccessibleName("Collapse sidebar");
    await expect(toggle(page)).toHaveAttribute("aria-controls", "app-sidebar");
    await pressToggle(page);
    await expect(toggle(page)).toHaveAttribute("aria-expanded", "false");
    await expect(toggle(page)).toHaveAccessibleName("Expand sidebar");
  });

  test("native title tooltips are gone; links keep their accessible names", async ({ page }) => {
    await clearChoice(page);
    await gotoShell(page, "/transactions");
    await expect(sidebar(page).locator("[title]")).toHaveCount(0);
    for (const label of ITEMS) await expect(item(page, label)).toHaveAccessibleName(label);
    await expect(sidebar(page).getByRole("link", { name: "Faylo dashboard" })).toBeVisible();
  });

  test("the active row, row size, hover and focus follow the mockup", async ({ page }) => {
    await clearChoice(page);
    await gotoShell(page, "/transactions");
    await expectRailWidth(page, 204);

    const active = item(page, "Transactions");
    await expect(active).toHaveCSS("background-color", CHIP_SAGE);
    await expect(active).toHaveCSS("color", "rgb(241, 243, 242)");
    await expect(active.locator("svg")).toHaveCSS("color", MINT);
    const activeBox = await active.boundingBox();
    expect(Math.round(activeBox.height)).toBe(44);
    const bar = await active.evaluate((node) => {
      const style = getComputedStyle(node, "::before");
      return { width: parseFloat(style.width), height: parseFloat(style.height), background: style.backgroundColor };
    });
    expect(bar).toEqual({ width: 3, height: 20, background: MINT });

    const inactive = item(page, "Accounts");
    await inactive.hover();
    await expect(inactive).toHaveCSS("background-color", RAISED);
    await expect(inactive).toHaveCSS("color", MIST);

    await page.getByRole("link", { name: "Faylo dashboard" }).focus();
    await page.keyboard.press("Tab");
    await expect(item(page, "Dashboard")).toBeFocused();
    await expect(item(page, "Dashboard")).toHaveCSS("outline-style", "solid");
    await expect(item(page, "Dashboard")).toHaveCSS("outline-color", MINT);
    await expect(item(page, "Dashboard")).toHaveCSS("outline-width", "2px");
    await expect(item(page, "Dashboard")).toHaveCSS("outline-offset", "-2px");
  });

  test("keyboard order is brand, the four items, then Collapse", async ({ page }) => {
    await chooseCollapsed(page);
    await gotoShell(page, "/transactions");
    await page.keyboard.press("Tab");
    await expect(page.getByRole("link", { name: "Skip to main content" })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("link", { name: "Faylo dashboard" })).toBeFocused();
    for (const label of ITEMS) {
      await page.keyboard.press("Tab");
      await expect(item(page, label)).toBeFocused();
    }
    await page.keyboard.press("Tab");
    await expect(toggle(page)).toBeFocused();
    await expect(toggle(page)).toHaveAccessibleName("Expand sidebar");
  });

  test("the lockup follows the logo: 24px mark, 7px gap, mark centred on the cap height", async ({ page }) => {
    await clearChoice(page);
    await gotoShell(page, "/transactions");
    await expectRailWidth(page, 204);
    const lockup = await sidebar(page).getByRole("link", { name: "Faylo dashboard" }).evaluate(async (link) => {
      await document.fonts.ready;
      const mark = link.querySelector("svg").getBoundingClientRect();
      const word = link.querySelector("span");
      const style = getComputedStyle(word);
      const context = document.createElement("canvas").getContext("2d");
      context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      const capHeight = context.measureText("H").actualBoundingBoxAscent;
      // A zero-size inline block sits on the text baseline.
      const probe = word.appendChild(document.createElement("i"));
      probe.style.display = "inline-block";
      const baseline = probe.getBoundingClientRect().bottom;
      probe.remove();
      return {
        box: [mark.width, mark.height],
        gap: word.getBoundingClientRect().left - mark.right,
        offset: mark.top + mark.height / 2 - (baseline - capHeight / 2),
      };
    });
    expect(lockup.box).toEqual([24, 24]);
    expect(lockup.gap).toBeCloseTo(7, 1);
    expect(Math.abs(lockup.offset), `mark centre is ${lockup.offset}px from the cap-height middle`).toBeLessThanOrEqual(0.75);
  });

  test("the collapsed icons keep their vertical position", async ({ page }) => {
    await clearChoice(page);
    await gotoShell(page, "/transactions");
    await expectRailWidth(page, 204);
    const expandedY = {};
    for (const label of ITEMS) {
      const box = await item(page, label).locator("svg").boundingBox();
      expandedY[label] = box.y + box.height / 2;
    }
    await pressToggle(page);
    await expectRailWidth(page, 72);
    for (const label of ITEMS) {
      const box = await item(page, label).locator("svg").boundingBox();
      expect(Math.abs(box.y + box.height / 2 - expandedY[label]), label).toBeLessThan(0.5);
    }
  });

  test("collapsed tooltips: hover and keyboard focus show them, Escape dismisses them, and the tooltip is topmost", async ({ page }) => {
    await chooseCollapsed(page);
    await gotoShell(page, "/transactions");
    await expectRailWidth(page, 72);
    await waitForHydration(toggle(page));

    await item(page, "Transactions").hover();
    const hoverTip = tooltipOf(page, "Transactions");
    await expect(hoverTip).toBeVisible();
    await expect(hoverTip).toHaveText("Transactions");
    expect(await isTopmostAtCentre(hoverTip)).toBe(true);
    const tipBox = await hoverTip.boundingBox();
    const railBox = await sidebar(page).boundingBox();
    expect(tipBox.x - (railBox.x + railBox.width)).toBeGreaterThanOrEqual(5);

    await page.getByRole("link", { name: "Faylo dashboard" }).focus();
    await page.keyboard.press("Tab");
    await expect(tooltipOf(page, "Dashboard")).toBeVisible();
    await page.keyboard.press("Tab");
    await expect(tooltipOf(page, "Accounts")).toBeVisible();
    expect(await isTopmostAtCentre(tooltipOf(page, "Accounts"))).toBe(true);

    await page.keyboard.press("Escape");
    await expect(tooltipOf(page, "Accounts")).toBeHidden();
    await expect(hoverTip).toBeHidden();

    // Moving focus or the pointer brings a tooltip back.
    await page.keyboard.press("Tab");
    await expect(tooltipOf(page, "Transactions")).toBeVisible();
    await item(page, "Categories").hover();
    await expect(tooltipOf(page, "Categories")).toBeVisible();
  });

  test("the collapsed toggle shows an Expand tooltip on focus", async ({ page }) => {
    await chooseCollapsed(page);
    await gotoShell(page, "/transactions");
    await page.getByRole("link", { name: "Categories", exact: true }).focus();
    await page.keyboard.press("Tab");
    await expect(toggle(page)).toBeFocused();
    await expect(toggle(page).locator(".sidebar-tip")).toBeVisible();
    await expect(toggle(page).locator(".sidebar-tip")).toHaveText("Expand sidebar");
  });

  test("the rail and offset widths hold at 1920 wide", async ({ page }) => {
    await page.setViewportSize(WIDE);
    await clearChoice(page);
    await gotoShell(page, "/transactions");
    await expectRailWidth(page, 204);
    expect(await page.locator("#app-sidebar + div").evaluate((node) => getComputedStyle(node).paddingLeft)).toBe("204px");
    await pressToggle(page);
    await expectRailWidth(page, 72);
    expect(await page.locator("#app-sidebar + div").evaluate((node) => getComputedStyle(node).paddingLeft)).toBe("72px");
  });

  test("reduced motion removes the width transition; otherwise it runs", async ({ page }) => {
    await clearChoice(page);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await gotoShell(page, "/transactions");
    const normal = await sidebar(page).evaluate((node) => parseFloat(getComputedStyle(node).transitionDuration));
    expect(normal).toBeGreaterThan(0.1);

    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.reload();
    await shellSettled(page);
    const reduced = await sidebar(page).evaluate((node) => parseFloat(getComputedStyle(node).transitionDuration));
    expect(reduced).toBeLessThanOrEqual(0.001);
  });
});

test.describe("breakpoint", () => {
  test("the sidebar starts at 1024px; the phone bottom navigation shows below it", async ({ page }) => {
    await clearChoice(page);
    await page.setViewportSize({ width: 1023, height: 900 });
    await gotoShell(page, "/transactions");
    await expect(sidebar(page)).toBeHidden();
    await expect(mobileNav(page)).toBeVisible();

    await page.setViewportSize({ width: 1024, height: 900 });
    await expect(sidebar(page)).toBeVisible();
    await expect(mobileNav(page)).toBeHidden();
  });
});

test.describe("phone bottom navigation", () => {
  test.use({ viewport: PHONE });

  test("the active item takes the tinted tile with a mint top bar, and items are at least 44px", async ({ page }) => {
    await clearChoice(page);
    await gotoShell(page, "/transactions");
    const nav = mobileNav(page);
    await expect(nav).toBeVisible();
    await expect(sidebar(page)).toBeHidden();

    const active = nav.getByRole("link", { name: "Transactions", exact: true });
    await expect(active).toHaveAttribute("aria-current", "page");
    await expect(active).toHaveCSS("background-color", CHIP_SAGE);
    await expect(active.locator("svg")).toHaveCSS("color", MINT);
    const bar = await active.evaluate((node) => {
      const style = getComputedStyle(node, "::before");
      return { width: parseFloat(style.width), height: parseFloat(style.height), background: style.backgroundColor };
    });
    expect(bar).toEqual({ width: 24, height: 3, background: MINT });

    for (const label of ITEMS) {
      const box = await nav.getByRole("link", { name: label, exact: true }).boundingBox();
      expect(box.height, label).toBeGreaterThanOrEqual(44);
    }
    await expect(nav.locator("[title]")).toHaveCount(0);
  });
});
