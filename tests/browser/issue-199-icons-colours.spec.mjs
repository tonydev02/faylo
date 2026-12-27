import { mkdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";

// #199: Lucide-based icons, the grouped icon picker and the ten colours, in today's Add category and Category settings
// forms. Fixtures are synthetic: each category is created through the Add category form in this run's own owner's data
// (run this file alone). Screenshots go to ~/.cache/faylo-redesign-notes/199-shots/ when FAYLO_199_SHOTS is unset.
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const NARROW = { width: 320, height: 640 };
const SHOTS = process.env.FAYLO_199_SHOTS ?? path.join(os.homedir(), ".cache/faylo-redesign-notes/199-shots");

test.describe.configure({ mode: "serial" });
mkdirSync(SHOTS, { recursive: true });

function rowFor(page, name) {
  return page.locator(".cat-row").filter({ has: page.locator(".cat-row-name", { hasText: name }) });
}

function drawerFor(page, name) {
  return page.getByRole("dialog", { name, exact: true });
}

async function openDrawer(page, name) {
  await rowFor(page, name).click();
  const dialog = drawerFor(page, name);
  await expect(dialog).toBeVisible();
  return dialog;
}

async function createCategory(page, { name, kind = "expense" }) {
    // The type comes from the active tab (#200): an income category is added from the Income tab.
  await page.goto(kind === "income" ? "/categories?tab=income&create=category" : "/categories?create=category");
  await page.getByLabel("Name", { exact: true }).fill(name);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page).toHaveURL(/categoryCreated=1/);
}

// The settings form of an open drawer: its Icon picker and Colour swatches.
async function openSettings(dialog) {
  await dialog.getByRole("button", { name: "Category settings", exact: true }).click();
  return dialog.locator(".cat-settings-form");
}

function picker(scope) {
  return scope.locator(".ip-picker");
}

function groupHeader(scope, label) {
  return picker(scope).getByRole("button", { name: new RegExp(`^${label.replace(/[&]/g, "\\$&")} \\d+ icons$`) });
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
  // The drawer slides in; a capture taken during the slide shows it half off the page.
  await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished)));
  await expectQuiet(page);
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`), fullPage: false });
}

function defineSuite(label, viewport) {
  // Every suite shares one owner in a run, so each category name carries the suite label.
  test.describe(`icons and colours at ${label} ${viewport.width}x${viewport.height}`, () => {
    test.use({ viewport });

    test("the picker opens with Most used open (16 icons, two rows of eight) and the other groups collapsed with counts", async ({ page }) => {
      await page.goto("/categories?create=category");
      const dialog = page.getByRole("dialog", { name: "Add category", exact: true });
      await expect(dialog).toBeVisible();
      const most = groupHeader(dialog, "Most used");
      await expect(most).toHaveAttribute("aria-expanded", "true");
      const mostGrid = picker(dialog).locator("#ip-group-most");
      const cells = mostGrid.locator("button[data-icon-pick]");
      await expect(cells).toHaveCount(16);
      const tops = await cells.evaluateAll((items) => items.map((item) => Math.round(item.getBoundingClientRect().top)));
      expect(new Set(tops).size).toBe(2);
      for (const top of new Set(tops)) expect(tops.filter((value) => value === top)).toHaveLength(8);
      await expect(groupHeader(dialog, "Food & drink")).toHaveAttribute("aria-expanded", "false");
      await expect(groupHeader(dialog, "Food & drink")).toContainText("16 icons");
      await expect(picker(dialog).locator("#ip-group-food")).toHaveCount(0);
      await expect(picker(dialog).locator(".ip-group-head")).toHaveCount(12);
      await shot(page, `add-${label}-collapsed`);
    });

    test("a group header opens and closes its icons, and Collapse all closes them all", async ({ page }) => {
      await page.goto("/categories?create=category");
      const dialog = page.getByRole("dialog", { name: "Add category", exact: true });
      await groupHeader(dialog, "Travel").click();
      await expect(groupHeader(dialog, "Travel")).toHaveAttribute("aria-expanded", "true");
      await expect(picker(dialog).locator("#ip-group-travel button[data-icon-pick]")).toHaveCount(11);
      await expect(groupHeader(dialog, "Most used")).toHaveAttribute("aria-expanded", "true");
      await dialog.getByRole("button", { name: "Collapse all", exact: true }).click();
      await expect(groupHeader(dialog, "Most used")).toHaveAttribute("aria-expanded", "false");
      await expect(groupHeader(dialog, "Travel")).toHaveAttribute("aria-expanded", "false");
      await expect(dialog.getByRole("button", { name: "Collapse all", exact: true })).toHaveCount(0);
      await expect(picker(dialog).locator("button[data-icon-pick]")).toHaveCount(0);
    });

    test("search filters across every group, and shows an empty line when nothing matches", async ({ page }) => {
      await page.goto("/categories?create=category");
      const dialog = page.getByRole("dialog", { name: "Add category", exact: true });
      await dialog.getByRole("searchbox", { name: "Search icons", exact: true }).fill("luggage");
      await expect(picker(dialog).getByRole("group", { name: "Matching icons", exact: true }).locator("button[data-icon-pick]")).toHaveCount(1);
      await expect(picker(dialog).getByRole("button", { name: "Luggage", exact: true })).toBeVisible();
      await expect(picker(dialog).locator(".ip-group-head")).toHaveCount(0);
      await dialog.getByRole("searchbox", { name: "Search icons", exact: true }).fill("zzqq");
      await expect(picker(dialog).getByText("No icons match “zzqq”.", { exact: true })).toBeVisible();
      await expect(dialog.getByRole("button", { name: "Collapse all", exact: true })).toHaveCount(0);
      await dialog.getByRole("searchbox", { name: "Search icons", exact: true }).fill("");
      await expect(groupHeader(dialog, "Most used")).toHaveAttribute("aria-expanded", "true");
      await shot(page, `add-${label}-search-empty`);
    });

    // Wrap-up B3: the icon search sits inside the category form, so Enter there must not submit it.
    test(`Enter in Search icons does not submit the Add category form (${label})`, async ({ page }) => {
      await page.goto("/categories?create=category");
      const dialog = page.getByRole("dialog", { name: "Add category", exact: true });
      const name = `Enter guard ${label}`;
      await dialog.getByLabel("Name", { exact: true }).fill(name);
      const search = dialog.getByRole("searchbox", { name: "Search icons", exact: true });
      await search.fill("food");
      // A server action is a POST: none may be sent, whether the save would succeed or be refused.
      const posts = [];
      page.on("request", (request) => {
        if (request.method() === "POST") posts.push(request.url());
      });
      await search.press("Enter");
      await page.waitForLoadState("networkidle");
      expect(posts, "Enter in the icon search must not submit the form").toEqual([]);
      await expect(dialog).toBeVisible();
      await expect(dialog.getByLabel("Name", { exact: true })).toHaveValue(name);
      await expect(page).toHaveURL(/create=category/);
      await expect(page).not.toHaveURL(/categoryCreated=1/);
    });

    test("a pick keeps the drawer's scroll position and leaves focus on the picked icon", async ({ page }) => {
      const name = `Scroll keep ${label}`;
      await createCategory(page, { name });
      await page.goto("/categories");
      const dialog = await openDrawer(page, name);
      const form = await openSettings(dialog);
      const body = dialog.locator(".app-drawer-body");
      await form.locator(".ip-picker").scrollIntoViewIfNeeded();
      await body.evaluate((element) => { element.scrollTop = element.scrollHeight / 3; });
      await expect.poll(() => body.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
      const before = await body.evaluate((element) => element.scrollTop);
      await groupHeader(form, "Travel").click();
      const target = picker(form).locator('button[data-icon-pick="tent"]');
      await target.scrollIntoViewIfNeeded();
      const scrollBefore = await body.evaluate((element) => element.scrollTop);
      await target.click();
      await expect(target).toHaveAttribute("aria-pressed", "true");
      expect(await body.evaluate((element) => element.scrollTop)).toBe(scrollBefore);
      expect(before).toBeGreaterThan(0);
      await expect(target).toBeFocused();
      await expect(target.locator(".ip-tick")).toHaveCount(1);
    });

    test("arrow keys move within the icon grid, and Tab leaves it", async ({ page }) => {
      await page.goto("/categories?create=category");
      const dialog = page.getByRole("dialog", { name: "Add category", exact: true });
      const first = picker(dialog).locator('#ip-group-most button[data-icon-pick="house"]');
      await first.focus();
      await page.keyboard.press("ArrowRight");
      await expect(picker(dialog).locator('#ip-group-most button[data-icon-pick="heart"]')).toBeFocused();
      await page.keyboard.press("ArrowDown");
      await expect(picker(dialog).locator('#ip-group-most button[data-icon-pick="card"]')).toBeFocused();
      await page.keyboard.press("ArrowLeft");
      await expect(picker(dialog).locator('#ip-group-most button[data-icon-pick="plane"]')).toBeFocused();
      await page.keyboard.press("ArrowUp");
      await expect(picker(dialog).locator('#ip-group-most button[data-icon-pick="house"]')).toBeFocused();
      await page.keyboard.press("Tab");
      const insideGrid = await page.evaluate(() => Boolean(document.activeElement?.closest("#ip-group-most")));
      expect(insideGrid).toBe(false);
    });

    test("a picked icon from a collapsed group is saved, shows in the list and the drawer header, and survives a reload", async ({ page }) => {
      const name = `Luggage saved ${label}`;
      await createCategory(page, { name });
      await page.goto("/categories");
      const dialog = await openDrawer(page, name);
      const form = await openSettings(dialog);
      await groupHeader(form, "Travel").click();
      await picker(form).locator('button[data-icon-pick="luggage"]').click();
      await form.getByRole("button", { name: "Save", exact: true }).click();
      await expect(page).toHaveURL(/categorySaved=1/);
      await expect(rowFor(page, name).locator(".cat-tile svg")).toHaveAttribute("data-icon", "luggage");
      await expect(dialog.locator(".cat-tile-lg svg")).toHaveAttribute("data-icon", "luggage");
      // The drawer covers the list on a phone, so the list is captured with the drawer closed.
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await expect(rowFor(page, name).locator(".cat-tile svg")).toHaveAttribute("data-icon", "luggage");
      await shot(page, `list-${label}`);
      await openDrawer(page, name);
      // A reload keeps the drawer open over the list, so the list is read again from its own page.
      await page.goto("/categories");
      await expect(rowFor(page, name).locator(".cat-tile svg")).toHaveAttribute("data-icon", "luggage");
      const reopened = await openSettings(await openDrawer(page, name));
      await groupHeader(reopened, "Travel").click();
      await expect(picker(reopened).locator('button[data-icon-pick="luggage"]')).toHaveAttribute("aria-pressed", "true");
    });

    test("an untouched colour keeps the icon's own colour; a chosen colour is marked, saved, and shown after reload", async ({ page }) => {
      const name = `Clay saved ${label}`;
      await createCategory(page, { name });
      await page.goto("/categories");
      await expect(rowFor(page, name).locator(".cat-tile")).toHaveAttribute("data-tint", "neutral");
      const dialog = await openDrawer(page, name);
      const form = await openSettings(dialog);
      // The settings picker starts like Add: Most used first and open, the other groups collapsed.
      await expect(picker(form).locator(".ip-group-head").first()).toContainText("Most used");
      await expect(groupHeader(form, "Most used")).toHaveAttribute("aria-expanded", "true");
      await expect(groupHeader(form, "Travel")).toHaveAttribute("aria-expanded", "false");
      const clay = form.getByRole("radio", { name: "Clay", exact: true });
      await expect(form.getByRole("radio", { name: "Grey", exact: true })).toHaveAttribute("aria-checked", "true");
      await clay.click();
      await expect(clay).toHaveAttribute("aria-checked", "true");
      await expect(clay.locator(".colour-dot svg")).toHaveCount(1);
      await expect(form.getByRole("radio", { name: "Grey", exact: true })).toHaveAttribute("aria-checked", "false");
      await shot(page, `settings-${label}-colour`);
      await form.getByRole("button", { name: "Save", exact: true }).click();
      await expect(page).toHaveURL(/categorySaved=1/);
      await expect(rowFor(page, name).locator(".cat-tile")).toHaveAttribute("data-tint", "clay");
      await expect(dialog.locator(".cat-tile-lg")).toHaveAttribute("data-tint", "clay");
      // A reload keeps the drawer open over the list, so the list is read again from its own page.
      await page.goto("/categories");
      await expect(rowFor(page, name).locator(".cat-tile")).toHaveAttribute("data-tint", "clay");
      const reopened = await openSettings(await openDrawer(page, name));
      await expect(reopened.getByRole("radio", { name: "Clay", exact: true })).toHaveAttribute("aria-checked", "true");
    });

    test("the Add category form saves a chosen icon and colour", async ({ page }) => {
      const name = `Pink add ${label}`;
      await page.goto("/categories?create=category");
      const dialog = page.getByRole("dialog", { name: "Add category", exact: true });
      await dialog.getByLabel("Name", { exact: true }).fill(name);
      await dialog.getByRole("radio", { name: "Pink", exact: true }).click();
      await groupHeader(dialog, "Accounts & money").click();
      await picker(dialog).locator('button[data-icon-pick="piggy-bank"]').click();
      await dialog.getByRole("button", { name: "Save", exact: true }).click();
      await expect(page).toHaveURL(/categoryCreated=1/);
      await expect(rowFor(page, name).locator(".cat-tile svg")).toHaveAttribute("data-icon", "piggy-bank");
      await expect(rowFor(page, name).locator(".cat-tile")).toHaveAttribute("data-tint", "pink");
    });

    test("the ten colours are named swatches with one selected at a time", async ({ page }) => {
      await page.goto("/categories?create=category");
      const dialog = page.getByRole("dialog", { name: "Add category", exact: true });
      const swatches = dialog.locator(".colour-swatches [role=radio]");
      await expect(swatches).toHaveCount(10);
      const names = await swatches.evaluateAll((items) => items.map((item) => item.getAttribute("aria-label")));
      expect(names).toEqual(["Grey", "Clay", "Gold", "Green", "Teal", "Sky", "Blue", "Indigo", "Violet", "Pink"]);
      await expect(dialog.getByRole("radio", { name: "Grey", exact: true })).toHaveAttribute("aria-checked", "true");
      await dialog.getByRole("radio", { name: "Sky", exact: true }).click();
      await expect(dialog.getByRole("radio", { name: "Sky", exact: true })).toHaveAttribute("aria-checked", "true");
      // One colour is selected at a time. The count is scoped to the swatches: the kind group above them is there only once the owner has categories set up.
      await expect(dialog.locator('.colour-swatches [aria-checked="true"]')).toHaveCount(1);
      const skyDot = await dialog.getByRole("radio", { name: "Sky", exact: true }).locator(".colour-dot").evaluate((element) => getComputedStyle(element).backgroundColor);
      expect(skyDot).toBe("rgb(143, 208, 225)");
    });

    // Wrap-up S9: a colour chosen with the arrow keys announces the change to the form, as a click does (the draft guard).
    test("a colour chosen with the arrow keys is a draft change, as a click is", async ({ page }) => {
      await page.goto("/categories?create=category");
      const dialog = page.getByRole("dialog", { name: "Add category", exact: true });
      const form = dialog.locator('form[data-draft-guard="true"]');
      await form.evaluate((element) => {
        window.__formInputs = 0;
        element.addEventListener("input", () => { window.__formInputs += 1; });
      });
      const formInputs = () => form.evaluate(() => window.__formInputs);
      await dialog.getByRole("radio", { name: "Grey", exact: true }).focus();
      await page.keyboard.press("ArrowRight");
      await expect(dialog.getByRole("radio", { name: "Clay", exact: true })).toHaveAttribute("aria-checked", "true");
      expect(await formInputs(), "an arrow-key colour change must announce an input to the form").toBe(1);
      await dialog.getByRole("radio", { name: "Sky", exact: true }).click();
      expect(await formInputs(), "a click announces an input as well").toBe(2);
    });

    if (label === "phone") {
      test("a row of eight icons fits 390px with targets of at least 44px", async ({ page }) => {
        await page.goto("/categories?create=category");
        const dialog = page.getByRole("dialog", { name: "Add category", exact: true });
        const cells = picker(dialog).locator("#ip-group-most button[data-icon-pick]");
        await expect(cells).toHaveCount(16);
        // Measure after the drawer's 180ms slide-in has finished; a box taken mid-slide is scaled (#200 round 4).
        await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished)));
        const boxes = await cells.evaluateAll((items) => items.map((item) => {
          const box = item.getBoundingClientRect();
          return { top: Math.round(box.top), width: box.width, height: box.height, left: box.left, right: box.right };
        }));
        expect(boxes.every((box) => box.width >= 44 && box.height >= 44)).toBe(true);
        expect(boxes.every((box) => box.left >= 0 && box.right <= 390)).toBe(true);
        expect(new Set(boxes.map((box) => box.top)).size).toBe(2);
      });
    }
  });
}

defineSuite("desktop", DESKTOP);
defineSuite("phone", PHONE);

test("the Add category form has no horizontal overflow at 320px", async ({ page }) => {
  await page.setViewportSize(NARROW);
  await page.goto("/categories?create=category");
  const dialog = page.getByRole("dialog", { name: "Add category", exact: true });
  await expect(dialog).toBeVisible();
  await expect(groupHeader(dialog, "Most used")).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await shot(page, "add-narrow-320");
});
