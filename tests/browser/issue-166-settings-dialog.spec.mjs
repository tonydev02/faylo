import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { expect, test } from "@playwright/test";

// Issue #166: the Settings dialog opened over another page. The dialog shows the same redesigned sections as the page,
// lands on Payment methods from the Categories and Transactions links (F5, F6), keeps the add, rename and archive
// drawer above it (F41 variants), names the draft each discard prompt discards (B3, F41, F46), and goes back with a
// dirty reporting period draft only after the prompt (#164 finding). Covers F3, F45, F46, F51 and F52 as well.
const SHOT_DIR = process.env.FAYLO_166_SHOTS_DIR ?? "";
const DESKTOP = { width: 1440, height: 900 };
const WIDE = { width: 1920, height: 1000 };
const PHONE = { width: 390, height: 844 };
const UNIQUE = Date.now();
const CARD_NAME = `Dialog card ${UNIQUE}`;

const dialogOf = (page) => page.getByRole("dialog", { name: "Settings", exact: true });
const addDrawer = (page) => page.getByRole("dialog", { name: "Add payment method", exact: true });
const methodRow = (page, name) => page.locator("#transactions .settings-method-row").filter({ hasText: name });

// The jump links and sections as the mockup draws them. The two numbers are the dialog's measured column and gap (mockup:
// 170px column, 32px gap). Tolerance is half a pixel each side for sub-pixel layout.
const NAV_COLUMN_PX = 170;
const NAV_GAP_PX = 32;
const DIALOG_WIDTH_PX = 880;
const NEAR = 1;

function near(actual, expected, tolerance = NEAR, message = "") {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${message} expected ${expected} +/- ${tolerance}, got ${actual}`);
}

// Console errors, warnings and uncaught page errors, for the no-console-problems check.
function consoleProblemsOf(page) {
  const messages = [];
  page.on("console", (message) => {
    if (["error", "warning"].includes(message.type())) messages.push(`${message.type()}: ${message.text()}`);
  });
  page.on("pageerror", (error) => messages.push(`pageerror: ${error.message}`));
  return () => messages;
}

// The draft guard and the drawers listen after hydration (#154). Wait for React on a control of the dialog first.
async function waitForReact(locator) {
  await locator.evaluate(async (element) => {
    for (let attempt = 0; attempt < 200; attempt += 1) {
      if (Object.keys(element).some((key) => key.startsWith("__reactProps"))) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    if (!Object.keys(element).some((key) => key.startsWith("__reactProps"))) throw new Error("the page did not hydrate");
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
}

async function shot(page, name) {
  if (!SHOT_DIR) return;
  await mkdir(SHOT_DIR, { recursive: true });
  await page.screenshot({ path: path.join(SHOT_DIR, `${name}.png`), caret: "initial" });
}

// Opens Settings through the avatar menu, from a page the dialog opens over.
async function openFromAccountMenu(page, from = "/categories?month=2026-10") {
  await page.goto(from);
  await waitForReact(page.getByRole("button", { name: "Account menu", exact: true, disabled: false }));
  await page.getByRole("button", { name: "Account menu", exact: true, disabled: false }).click();
  await page.getByRole("link", { name: "Settings", exact: true }).click();
  await expect(page).toHaveURL(/\/settings$/);
  await expect(dialogOf(page)).toBeVisible();
  await waitForReact(dialogOf(page).getByRole("button", { name: "Edit reporting period", exact: true }));
}

// Creates a credit card (no linked account needed) through the dialog's own add drawer.
async function createCard(page, name) {
  await page.locator("#transactions").getByRole("button", { name: "Add payment method", exact: true }).first().click();
  const drawer = addDrawer(page);
  await expect(drawer).toBeVisible();
  await drawer.getByLabel("Method type").selectOption("credit_card");
  await drawer.getByLabel("Method name").fill(name);
  await drawer.getByRole("button", { name: "Add payment method", exact: true }).click();
  await expect(page).toHaveURL(/methodCreated=1/);
  await expect(methodRow(page, name)).toBeVisible();
}

// True when the topmost element at the centre of the open drawer is inside the drawer, so the drawer is above the dialog.
async function drawerIsOnTop(page) {
  return page.evaluate(() => {
    const drawer = [...document.querySelectorAll("dialog.app-drawer")].find((element) => element.open);
    if (!drawer) return false;
    const rect = drawer.getBoundingClientRect();
    const topmost = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    return drawer.contains(topmost);
  });
}

test.describe("Settings dialog at desktop width (#166)", () => {
  test.use({ viewport: DESKTOP });

  test("item 1 and F52: the avatar-menu dialog has the redesigned frame at its first open, not the old layout", async ({ page }) => {
    const errors = consoleProblemsOf(page);
    await openFromAccountMenu(page);
    const dialog = dialogOf(page);
    const box = await dialog.boundingBox();
    assert.ok(box, "the dialog is rendered");
    near(box.width, DIALOG_WIDTH_PX, 2, "dialog width");
    assert.ok(box.height >= 560, `the desktop dialog is at least 560px tall, got ${box.height}`);

    const nav = await dialog.locator(".settings-section-nav").boundingBox();
    const sections = await dialog.locator(".settings-sections").boundingBox();
    assert.ok(nav && sections, "jump links and sections are rendered");
    near(nav.width, NAV_COLUMN_PX, NEAR, "jump link column width");
    near(sections.x - nav.x, NAV_COLUMN_PX + NAV_GAP_PX, NEAR, "sections start after the column and the gap");
    await expect(dialog.locator(".settings-page-header h1")).toBeHidden();
    await expect(dialog.locator(".settings-section-nav a")).toHaveCount(3);
    for (const link of await dialog.locator(".settings-section-nav a").all()) {
      assert.ok(((await link.boundingBox())?.height ?? 0) >= 44, "each jump link is at least 44px tall");
    }
    await expect(dialog.getByRole("heading", { name: "General", exact: true })).toBeVisible();
    await expect(dialog.getByRole("heading", { name: "Payment methods", exact: true })).toBeVisible();
    await expect(dialog.getByRole("heading", { name: "Owner account", exact: true })).toBeVisible();
    await shot(page, "dialog-rest-desktop");
    expect(errors()).toEqual([]);
  });

  test("F52 and item 1: the dialog and the page render one frame, with the same sections, jump links and buttons", async ({ page }) => {
    await openFromAccountMenu(page);
    const dialog = dialogOf(page);
    const dialogLinks = await dialog.locator(".settings-section-nav a").allTextContents();
    expect(dialogLinks).toEqual(["General", "Payment methods", "Account"]);
    await expect(dialog.locator("#general")).toBeVisible();
    await expect(dialog.locator("#transactions")).toBeAttached();
    await expect(dialog.locator("#account")).toBeAttached();
    await expect(dialog.getByRole("button", { name: "Edit reporting period", exact: true })).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Sign out", exact: true })).toBeVisible();

    await page.goto("/settings");
    await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible();
    const pageLinks = await page.locator(".settings-section-nav a").allTextContents();
    expect(pageLinks).toEqual(dialogLinks);
  });

  test("F5: the Categories Payment methods link opens the dialog on Payment methods (#transactions kept)", async ({ page }) => {
    await page.goto("/categories?month=2026-10");
    await waitForReact(page.locator("#main-content").getByRole("link", { name: "Payment methods", exact: true }));
    await page.locator("#main-content").getByRole("link", { name: "Payment methods", exact: true }).click();
    await expect(page).toHaveURL(/\/settings#transactions$/);
    const dialog = dialogOf(page);
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("link", { name: "Payment methods", exact: true })).toHaveAttribute("aria-current", "location");
    const section = await dialog.locator("#transactions").boundingBox();
    const body = dialog.locator(".settings-dialog-content");
    const content = await body.boundingBox();
    assert.ok(section && content, "section and dialog body are rendered");
    const scroll = await body.evaluate((element) => ({ top: element.scrollTop, max: element.scrollHeight - element.clientHeight }));
    // The body scrolls the section to its top (the 24px body padding), or to its end when the section is near the end.
    const atTop = Math.abs(section.y - content.y - 24) <= 3;
    assert.ok(atTop || scroll.top >= scroll.max - 1, `Payment methods is scrolled into the dialog body (offset ${section.y - content.y}, scrolled ${scroll.top} of ${scroll.max})`);
    assert.ok(scroll.top > 0, "the dialog body moved to the section");
  });

  test("F6: the Transactions Manage payment methods link opens the dialog on Payment methods", async ({ page }) => {
    await page.goto("/transactions?create=expense");
    await page.getByRole("link", { name: "Manage payment methods", exact: true }).click();
    await expect(page).toHaveURL(/\/settings#transactions$/);
    const dialog = dialogOf(page);
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("link", { name: "Payment methods", exact: true })).toHaveAttribute("aria-current", "location");
  });

  test("F3 and F45: the dialog title bar names Settings and its close target is 44px", async ({ page }) => {
    await openFromAccountMenu(page);
    const bar = await dialogOf(page).locator(".settings-dialog-bar").boundingBox();
    assert.ok(bar, "title bar is rendered");
    near(bar.height, 60, 1, "title bar height");
    const close = await page.getByRole("button", { name: "Close Settings", exact: true }).boundingBox();
    assert.ok(close && close.width >= 44 && close.height >= 44, "close target is at least 44x44");
  });

  // Wrap-up S14: a drag that starts inside Settings and ends on the scrim keeps it open; a press and release on the scrim
  // still close it. Settings locks the page scroll like the other drawers while it is open.
  test("S14: a drag from inside Settings onto the scrim keeps it open, a scrim click closes it, and the page scroll is locked while open", async ({ page }) => {
    await openFromAccountMenu(page);
    const dialog = dialogOf(page);
    const content = await dialog.locator(".settings-dialog-content").boundingBox();
    assert.ok(content, "the Settings content is rendered");
    expect(await page.evaluate(() => document.documentElement.style.overflow), "page scroll is locked while Settings is open").toBe("hidden");
    await page.mouse.move(content.x + 20, content.y + 20);
    await page.mouse.down();
    await page.mouse.move(8, 8, { steps: 4 });
    await page.mouse.up();
    await expect(dialog).toBeVisible();
    await page.mouse.click(8, 8);
    await expect(dialog).toBeHidden();
    expect(await page.evaluate(() => document.documentElement.style.overflow), "page scroll is released when Settings closes").toBe("");
  });

  // R2: a declined discard keeps Settings open, and a second Escape that the browser closes natively must not leave Settings
  // hidden with the page scroll locked. The last Escape accepts the discard, so every close path releases the scroll.
  test("S14: Escape twice with a declined discard keeps Settings visible with its draft, and the page scroll follows each close", async ({ page }) => {
    await openFromAccountMenu(page);
    const dialog = dialogOf(page);
    const computedHtmlOverflow = () => page.evaluate(() => getComputedStyle(document.documentElement).overflow);
    await dialog.getByRole("button", { name: "Edit reporting period", exact: true }).click();
    await dialog.locator("#period-start-day").selectOption("25");
    for (let press = 0; press < 2; press += 1) {
      const prompt = page.waitForEvent("dialog", { timeout: 10_000 });
      const escape = page.keyboard.press("Escape");
      await (await prompt).dismiss();
      await escape;
      await expect(dialog).toBeVisible();
      await expect(dialog.locator("#period-start-day")).toHaveValue("25");
      expect(await computedHtmlOverflow(), "page scroll stays locked while Settings is open").toBe("hidden");
    }
    const accepted = page.waitForEvent("dialog", { timeout: 10_000 });
    const escape = page.keyboard.press("Escape");
    await (await accepted).accept();
    await escape;
    await expect(dialog).toBeHidden();
    expect(await computedHtmlOverflow(), "page scroll is released after the accepted close").not.toBe("hidden");
  });

  test("item 3, F41 and F51: the add drawer opens above the dialog; Escape closes only the drawer and focus returns to its opener", async ({ page }) => {
    await openFromAccountMenu(page);
    const dialog = dialogOf(page);
    const addButton = page.locator("#transactions").getByRole("button", { name: "Add payment method", exact: true }).first();
    await addButton.click();
    await expect(addDrawer(page)).toBeVisible();
    await expect.poll(() => drawerIsOnTop(page)).toBe(true);
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(addDrawer(page)).toBeHidden();
    await expect(dialog).toBeVisible();
    await expect(addButton).toBeFocused();

    await page.keyboard.press("Escape");
    await expect(page).toHaveURL(/\/categories\?month=2026-10$/);
    await expect(dialog).toBeHidden();
    // Opened from the avatar menu: focus returns to the menu trigger (the Settings item has closed with the menu).
    await expect(page.getByRole("button", { name: "Account menu", exact: true, disabled: false })).toBeFocused();
  });

  test("item 3 and F51: the rename drawer returns focus to the method row that opened it, and Escape closes only that layer", async ({ page }) => {
    await openFromAccountMenu(page);
    await createCard(page, CARD_NAME);
    const row = methodRow(page, CARD_NAME);
    await row.click();
    const rename = page.getByRole("dialog", { name: CARD_NAME, exact: true });
    await expect(rename).toBeVisible();
    await expect.poll(() => drawerIsOnTop(page)).toBe(true);
    await page.keyboard.press("Escape");
    await expect(rename).toBeHidden();
    await expect(row).toBeFocused();
    // A close of the dialog would navigate back; give it time to land before asserting the dialog stayed open.
    await page.waitForTimeout(500);
    await expect(dialogOf(page)).toBeVisible();
    await expect(page).toHaveURL(/\/settings(\?|#|$)/);
  });

  test("F41 dialog variant: an unsaved add draft asks with the payment-method wording; Cancel keeps it, OK discards it and keeps the dialog", async ({ page }) => {
    await openFromAccountMenu(page);
    await page.locator("#transactions").getByRole("button", { name: "Add payment method", exact: true }).first().click();
    const drawer = addDrawer(page);
    await drawer.getByLabel("Method name").fill("Unsaved dialog draft");
    const prompt = page.waitForEvent("dialog");
    const cancel = drawer.getByRole("button", { name: "Cancel", exact: true }).click();
    const message = await prompt;
    assert.equal(message.message(), "Discard your unsaved payment-method changes and continue?");
    await message.dismiss();
    await cancel;
    await expect(drawer).toBeVisible();
    await expect(drawer.getByLabel("Method name")).toHaveValue("Unsaved dialog draft");

    const accepted = page.waitForEvent("dialog");
    const cancelAgain = drawer.getByRole("button", { name: "Cancel", exact: true }).click();
    await (await accepted).accept();
    await cancelAgain;
    await expect(drawer).toBeHidden();
    await expect(dialogOf(page)).toBeVisible();
  });

  test("B3 and F46: closing the dialog with an unsaved reporting period change names the reporting period, not payment methods", async ({ page }) => {
    await openFromAccountMenu(page);
    const dialog = dialogOf(page);
    await dialog.getByRole("button", { name: "Edit reporting period", exact: true }).click();
    await dialog.locator("#period-start-day").selectOption("25");

    const prompt = page.waitForEvent("dialog");
    const close = page.getByRole("button", { name: "Close Settings", exact: true }).click();
    const message = await prompt;
    assert.equal(message.type(), "confirm");
    assert.equal(message.message(), "Discard your unsaved reporting period change and close Settings?");
    await message.dismiss();
    await close;
    await expect(dialog).toBeVisible();
    await expect(dialog.locator("#period-start-day")).toHaveValue("25");

    // A native prompt holds the key press until it is answered, so the press is started before the prompt is awaited.
    const escapePrompt = page.waitForEvent("dialog");
    const escapePress = page.keyboard.press("Escape");
    const escapeMessage = await escapePrompt;
    assert.equal(escapeMessage.message(), "Discard your unsaved reporting period change and close Settings?");
    await escapeMessage.accept();
    await escapePress;
    await expect(page).toHaveURL(/\/categories\?month=2026-10$/);
    await expect(dialog).toBeHidden();
  });

  test("F41 with two drafts: the drawer prompt uses the generic wording (mockup discard-generic); the period draft stays until its own close prompt", async ({ page }) => {
    await openFromAccountMenu(page);
    const dialog = dialogOf(page);
    await dialog.getByRole("button", { name: "Edit reporting period", exact: true }).click();
    await dialog.locator("#period-start-day").selectOption("25");
    await page.locator("#transactions").getByRole("button", { name: "Add payment method", exact: true }).first().click();
    const drawer = addDrawer(page);
    await drawer.getByLabel("Method name").fill("Draft beside a period draft");

    const prompt = page.waitForEvent("dialog");
    const cancel = drawer.getByRole("button", { name: "Cancel", exact: true }).click();
    const message = await prompt;
    assert.equal(message.message(), "Discard your unsaved changes and continue?");
    await message.accept();
    await cancel;
    await expect(drawer).toBeHidden();
    await expect(dialog.locator("#period-start-day")).toHaveValue("25");

    const closePrompt = page.waitForEvent("dialog");
    const closeClick = page.getByRole("button", { name: "Close Settings", exact: true }).click();
    const closeMessage = await closePrompt;
    assert.equal(closeMessage.message(), "Discard your unsaved reporting period change and close Settings?");
    await closeMessage.dismiss();
    await closeClick;
    await expect(dialog).toBeVisible();
  });

  test("item 5 (#164 finding): browser Back in the dialog with a dirty reporting period draft asks first; Cancel stays, OK leaves", async ({ page }) => {
    await openFromAccountMenu(page);
    const dialog = dialogOf(page);
    await dialog.getByRole("button", { name: "Edit reporting period", exact: true }).click();
    await dialog.locator("#period-start-day").selectOption("25");

    const prompt = page.waitForEvent("dialog");
    const back = page.goBack().catch(() => undefined);
    const message = await prompt;
    assert.equal(message.message(), "Discard your unsaved reporting period change and continue?");
    await message.dismiss();
    await back;
    await expect(page).toHaveURL(/\/settings$/);
    await expect(dialog).toBeVisible();
    await expect(dialog.locator("#period-start-day")).toHaveValue("25");

    const acceptedPrompt = page.waitForEvent("dialog");
    const leave = page.goBack();
    await (await acceptedPrompt).accept();
    await leave;
    await expect(page).toHaveURL(/\/categories\?month=2026-10$/);
    await expect(dialog).toBeHidden();
  });

  test("F52 jump links move within the dialog and keep the hash", async ({ page }) => {
    await openFromAccountMenu(page);
    const dialog = dialogOf(page);
    await dialog.getByRole("link", { name: "Account", exact: true }).click();
    await expect(page).toHaveURL(/\/settings#account$/);
    await expect(dialog.getByRole("link", { name: "Account", exact: true })).toHaveAttribute("aria-current", "location");
    await expect(dialog).toBeVisible();
  });

  test("the dialog layout is 880px wide at 1920x1000 too (F52)", async ({ page }) => {
    await page.setViewportSize(WIDE);
    await openFromAccountMenu(page);
    const box = await dialogOf(page).boundingBox();
    assert.ok(box, "the dialog is rendered at 1920");
    near(box.width, DIALOG_WIDTH_PX, 2, "dialog width at 1920");
    await shot(page, "dialog-rest-wide");
  });
});

test.describe("Settings dialog at phone width (#166)", () => {
  test.use({ viewport: PHONE, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });

  test("F52: the phone dialog is full screen, the jump links are one row above the sections, and the title is hidden", async ({ page }) => {
    await openFromAccountMenu(page, "/transactions");
    const dialog = dialogOf(page);
    const box = await dialog.boundingBox();
    assert.ok(box && box.x === 0 && box.y === 0 && box.width === PHONE.width && box.height >= PHONE.height - 1, "the dialog fills the phone screen");
    await expect(dialog.locator(".settings-page-header h1")).toBeHidden();
    const nav = await dialog.locator(".settings-section-nav").boundingBox();
    const first = await dialog.locator("#general").boundingBox();
    assert.ok(nav && first, "jump links and the first section are rendered");
    assert.ok(nav.y < first.y, "the jump links come before the sections");
    for (const link of await dialog.locator(".settings-section-nav a").all()) {
      assert.ok(((await link.boundingBox())?.height ?? 0) >= 44, "each phone jump link is at least 44px tall");
    }
    await shot(page, "dialog-rest-phone");
  });

  test("F5 and F6 at phone width: Payment methods is in view when the dialog opens from Categories", async ({ page }) => {
    await page.goto("/categories?month=2026-10");
    await waitForReact(page.locator("#main-content").getByRole("link", { name: "Payment methods", exact: true }));
    await page.locator("#main-content").getByRole("link", { name: "Payment methods", exact: true }).click();
    await expect(page).toHaveURL(/\/settings#transactions$/);
    const dialog = dialogOf(page);
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("link", { name: "Payment methods", exact: true })).toHaveAttribute("aria-current", "location");
    await shot(page, "dialog-payment-methods-phone");
  });

  test("item 3 at phone width: the add drawer is a sheet above the full-screen dialog, and Escape closes only the sheet", async ({ page }) => {
    await openFromAccountMenu(page, "/transactions");
    const dialog = dialogOf(page);
    await page.locator("#transactions").getByRole("button", { name: "Add payment method", exact: true }).first().click();
    await expect(addDrawer(page)).toBeVisible();
    await expect.poll(() => drawerIsOnTop(page)).toBe(true);
    await shot(page, "dialog-methods-add-phone");
    await page.keyboard.press("Escape");
    await expect(addDrawer(page)).toBeHidden();
    await expect(dialog).toBeVisible();
  });

  test("B3 at phone width: the reporting period close prompt names the period", async ({ page }) => {
    await openFromAccountMenu(page, "/transactions");
    const dialog = dialogOf(page);
    await dialog.getByRole("button", { name: "Edit reporting period", exact: true }).click();
    await dialog.locator("#period-start-day").selectOption("26");
    const prompt = page.waitForEvent("dialog");
    const close = page.getByRole("button", { name: "Close Settings", exact: true }).click();
    const message = await prompt;
    assert.equal(message.message(), "Discard your unsaved reporting period change and close Settings?");
    await message.dismiss();
    await close;
    await expect(dialog).toBeVisible();
    await expect(dialog.locator("#period-start-day")).toHaveValue("26");
  });
});
