import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { APP_ORIGIN } from "./constants.mjs";
import { waitForHydration } from "./hydration.mjs";

// #209: on Transactions the period control leaves the toolbar and sits on the page title row, right-aligned and vertically
// centred with "Transactions". Filters leads the toolbar. On a phone the control takes its own full-width row under the title.
// The Dashboard Monthly summary keeps its own title row (#196, decision 13). Every figure comes from the owner's own data;
// no fixture is written here. Screenshots go to ~/.cache/faylo-redesign-notes/209-shots/ (FAYLO_209_SHOTS overrides).
const DESKTOP = { width: 1440, height: 900 };
const WIDE_1280 = { width: 1280, height: 800 };
const PHONE = { width: 390, height: 844 };
const SHOTS = process.env.FAYLO_209_SHOTS ?? path.join(os.homedir(), ".cache/faylo-redesign-notes/209-shots");

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

mkdirSync(SHOTS, { recursive: true });

function tokyoToday() {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const get = (type) => parts.find((part) => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

// The current period as the URL carries it, "YYYY-MM", and its accessible name ("so far" marks the current month).
function currentPeriod() {
  return tokyoToday().slice(0, 7);
}

function currentName() {
  const key = currentPeriod();
  return `${MONTH_NAMES[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)} · so far`;
}

function nameButton(scope) {
  return scope.getByRole("group", { name: "Reporting period" }).locator('button[aria-haspopup="dialog"]');
}

function periodPanel(page) {
  return page.getByRole("dialog", { name: "Choose a period" });
}

// Sets the sidebar choice the way the app saves it (a cookie read on the next page load).
async function setSidebar(page, expanded) {
  await page.context().addCookies([{ name: "faylo-sidebar", value: expanded ? "expanded" : "collapsed", url: APP_ORIGIN }]);
}

// The title, the control, the toolbar and its Filters button, and the page content's edges, read in one call so the layout
// cannot move between the reads.
async function transactionsLayout(page) {
  return page.evaluate(() => {
    const rect = (element) => {
      if (!element) return null;
      const box = element.getBoundingClientRect();
      return { left: box.left, top: box.top, right: box.right, bottom: box.bottom, width: box.width, height: box.height };
    };
    const content = document.querySelector(".tx-page");
    const style = getComputedStyle(content);
    const inset = (name) => parseFloat(style.getPropertyValue(name));
    const box = content.getBoundingClientRect();
    const control = document.querySelector('.tx-page [role="group"][aria-label="Reporting period"]');
    const toolbar = document.querySelector(".tx-toolbar");
    return {
      title: rect(document.querySelector(".tx-page h1")),
      control: rect(control),
      controlInToolbar: Boolean(toolbar && control && toolbar.contains(control)),
      toolbar: rect(toolbar),
      filters: rect(document.querySelector("#filter-btn")),
      summaryOrToolbar: rect(document.querySelector(".tx-page .tx-summary, .tx-page .tx-summary-empty, .tx-page .tx-toolbar")),
      contentLeft: box.left + inset("padding-left") + inset("border-left-width"),
      contentRight: box.right - inset("padding-right") - inset("border-right-width"),
    };
  });
}

// Every state must leave the page clean: no console error or warning, no uncaught page error, and no issue badge from
// the Next.js dev overlay (its issues badge is absent when there are none).
const pageProblems = new WeakMap();

test.beforeEach(async ({ page }) => {
  const problems = [];
  pageProblems.set(page, problems);
  page.on("console", (message) => {
    if (message.type() === "error" || message.type() === "warning") problems.push(`console.${message.type()}: ${message.text()}`);
  });
  page.on("pageerror", (error) => problems.push(`pageerror: ${error.message}`));
});

async function devOverlayIssueCount(page) {
  return page.evaluate(() => {
    const root = document.querySelector("nextjs-portal")?.shadowRoot;
    if (!root?.querySelector("[data-issues]")) return null;
    return root.querySelector("[data-issues-count]")?.textContent ?? "present";
  });
}

async function expectQuiet(page) {
  expect(pageProblems.get(page) ?? [], "console errors, warnings and page errors so far").toEqual([]);
  expect(await devOverlayIssueCount(page), "Next.js dev overlay issue count").toBeNull();
}

test.afterEach(async ({ page }) => {
  await expectQuiet(page);
});

async function shot(page, name) {
  // The panel and the drawer animate in; a capture taken during the animation shows them half drawn.
  await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished)));
  await expectQuiet(page);
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: false });
}

// The panel is anchored to the control on desktop and inside the viewport at every size.
async function expectPanelInside(page, viewport, phone) {
  const panel = await periodPanel(page).boundingBox();
  assert.ok(panel, "the period panel is laid out");
  assert.ok(panel.x >= 0 && panel.x + panel.width <= viewport.width, `panel x ${panel.x} width ${panel.width} at ${viewport.width}`);
  assert.ok(panel.y >= 0 && panel.y + panel.height <= viewport.height, `panel y ${panel.y} height ${panel.height} at ${viewport.height}`);
  if (phone) {
    assert.ok(panel.y + panel.height >= viewport.height - 1, "on a phone the panel is a bottom sheet");
    return;
  }
  const name = await nameButton(page).boundingBox();
  assert.ok(Math.abs(panel.y - (name.y + name.height + 8)) <= 2, `panel top ${panel.y} is not under the control ${name.y + name.height}`);
  assert.ok(Math.abs(panel.x + panel.width - (name.x + name.width)) <= 2, `panel right ${panel.x + panel.width} is not the control's right ${name.x + name.width}`);
}

test.describe("Transactions period control on the title row (#209)", () => {
  test.describe.configure({ mode: "serial" });

  for (const [label, viewport, expanded] of [
    ["1440 with the sidebar expanded", DESKTOP, true],
    ["1440 with the sidebar collapsed", DESKTOP, false],
    ["1280 with the sidebar expanded", WIDE_1280, true],
  ]) {
    test(`the control is on the title row, right-aligned and centred on the title, and Filters leads the toolbar at ${label}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await setSidebar(page, expanded);
      await page.goto(`/transactions?period=${currentPeriod()}`);
      const control = nameButton(page);
      await expect(control).toHaveAccessibleName(currentName());
      await expect(page.locator(".period-name-full")).toBeVisible();
      const layout = await transactionsLayout(page);
      assert.ok(layout.title && layout.control, "the title and the control are laid out");

      assert.equal(layout.controlInToolbar, false, "the control is no longer in the toolbar");
      assert.ok(layout.control.top < layout.title.bottom && layout.control.bottom > layout.title.top, `control ${JSON.stringify(layout.control)} does not overlap the title row ${JSON.stringify(layout.title)}`);
      const centreDelta = (layout.control.top + layout.control.bottom) / 2 - (layout.title.top + layout.title.bottom) / 2;
      assert.ok(Math.abs(centreDelta) <= 1, `control centre is ${centreDelta}px from the title centre`);
      assert.ok(Math.abs(layout.control.right - layout.contentRight) <= 1, `control right ${layout.control.right} is not the content edge ${layout.contentRight}`);
      assert.ok(layout.control.left - layout.title.right >= 12, `control starts ${layout.control.left - layout.title.right}px after the title`);

      // Filters leads the toolbar: its first row, at the toolbar's left edge.
      assert.ok(layout.filters && layout.toolbar, "Filters and the toolbar are laid out");
      assert.ok(Math.abs(layout.filters.left - layout.toolbar.left) <= 1, `Filters starts at ${layout.filters.left}, the toolbar at ${layout.toolbar.left}`);
      assert.ok(Math.abs(layout.filters.top - layout.toolbar.top) <= 1, `Filters is not on the toolbar's first row`);
      await shot(page, `tx-${label.replace(/[^a-z0-9]+/gi, "-")}-closed`);

      await waitForHydration(control);
      await control.click();
      await expect(periodPanel(page)).toBeVisible();
      await expectPanelInside(page, viewport, false);
      await shot(page, `tx-${label.replace(/[^a-z0-9]+/gi, "-")}-open`);
      await page.keyboard.press("Escape");
      await expect(periodPanel(page)).toHaveCount(0);
    });
  }

  test("on a phone the control spans the content width on its own row under the title, above the summary", async ({ page }) => {
    await page.setViewportSize(PHONE);
    await page.goto(`/transactions?period=${currentPeriod()}`);
    const control = nameButton(page);
    await expect(control).toHaveAccessibleName(currentName());
    const layout = await transactionsLayout(page);
    assert.ok(layout.title && layout.control, "the title and the control are laid out");

    assert.equal(layout.controlInToolbar, false, "the control is no longer in the toolbar");
    assert.ok(Math.abs(layout.control.left - layout.contentLeft) <= 1, `control starts ${layout.control.left}, the content at ${layout.contentLeft}`);
    assert.ok(Math.abs(layout.control.right - layout.contentRight) <= 1, `control ends ${layout.control.right}, the content at ${layout.contentRight}`);
    assert.ok(layout.control.top >= layout.title.bottom - 0.5, `control ${layout.control.top} is not under the title ${layout.title.bottom}`);
    assert.ok(layout.summaryOrToolbar, "the summary or the toolbar follows the control");
    assert.ok(layout.control.bottom <= layout.summaryOrToolbar.top + 0.5, `control bottom ${layout.control.bottom} overlaps the next block at ${layout.summaryOrToolbar.top}`);

    assert.ok(layout.filters && layout.toolbar, "Filters and the toolbar are laid out");
    assert.ok(Math.abs(layout.filters.left - layout.toolbar.left) <= 1, `Filters starts at ${layout.filters.left}, the toolbar at ${layout.toolbar.left}`);
    assert.ok(Math.abs(layout.filters.top - layout.toolbar.top) <= 1, "Filters is not on the toolbar's first row");

    await shot(page, "tx-390-closed");
    await waitForHydration(control);
    await control.click();
    await expect(periodPanel(page)).toBeVisible();
    await expectPanelInside(page, PHONE, true);
    await shot(page, "tx-390-open");
  });

  test("the Dashboard Monthly summary keeps its control on its title row, right-aligned (unchanged by #209)", async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await setSidebar(page, true);
    await page.goto(`/?month=${currentPeriod()}`);
    const card = page.getByRole("region", { name: "Monthly summary" });
    await expect(nameButton(card)).toBeVisible();
    const layout = await page.evaluate(() => {
      const title = document.getElementById("monthly-summary-title").getBoundingClientRect();
      const section = document.querySelector('section[aria-labelledby="monthly-summary-title"]');
      const group = section.querySelector('[role="group"][aria-label="Reporting period"]').getBoundingClientRect();
      const style = getComputedStyle(section);
      const box = section.getBoundingClientRect();
      const contentRight = box.right - parseFloat(style.paddingRight) - parseFloat(style.borderRightWidth);
      return { title: [title.left, title.top, title.right, title.bottom], control: [group.left, group.top, group.right, group.bottom], contentRight };
    });
    assert.ok(layout.control[1] < layout.title[3] && layout.control[3] > layout.title[1], "the Dashboard control overlaps the title row");
    assert.ok(Math.abs(layout.control[2] - layout.contentRight) <= 1, `Dashboard control right ${layout.control[2]} is not the card edge ${layout.contentRight}`);
    await shot(page, "dashboard-card-1440");
  });
});
