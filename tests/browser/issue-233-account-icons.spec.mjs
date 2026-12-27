import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { AUTH_STATE_PATH } from "./constants.mjs";

// #233: an icon and a colour for each account, in the Accounts list, the drawer header and the drawer's icon and colour
// picker. One serial flow over synthetic fixtures seeded through the REST API (local Supabase only). The "shots" test saves
// the screenshots of the old and the new code when FAYLO_233_SHOTS names a folder.
const SUPABASE_URL = process.env.LOCAL_SUPABASE_URL ?? "";
const PUBLISHABLE_KEY = process.env.LOCAL_SUPABASE_PUBLISHABLE_KEY ?? "";
const OWNER_ID = process.env.FAYLO_BROWSER_TEST_OWNER_ID ?? "";
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };

test.describe.configure({ mode: "serial" });
test.use({ viewport: DESKTOP });

const state = {};

function tokyoDate(offsetDays = 0) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const get = (type) => parts.find((part) => part.type === type)?.value ?? "";
  const date = new Date(`${get("year")}-${get("month")}-${get("day")}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + offsetDays);
  return date.toISOString().slice(0, 10);
}

async function authorised() {
  assert.ok(new URL(SUPABASE_URL).hostname === "127.0.0.1" || new URL(SUPABASE_URL).hostname === "localhost", "browser fixtures must use local Supabase only");
  assert.ok(PUBLISHABLE_KEY.length > 0 && OWNER_ID.length > 0);
  const authState = JSON.parse(await readFile(path.resolve(process.cwd(), AUTH_STATE_PATH), "utf8"));
  const cookie = authState.cookies.find((item) => item.value.startsWith("base64-"));
  assert.ok(cookie, "the local synthetic owner session must exist");
  const session = JSON.parse(Buffer.from(cookie.value.slice("base64-".length), "base64url").toString("utf8"));
  assert.equal(session.user.id, OWNER_ID);
  return session.access_token;
}

async function api(request, method, pathName, token, body) {
  const response = await request.fetch(`${SUPABASE_URL}${pathName}`, {
    method,
    headers: { apikey: PUBLISHABLE_KEY, Authorization: `Bearer ${token}`, "Content-Type": "application/json", Prefer: "return=representation" },
    data: body,
  });
  const text = await response.text();
  assert.ok(response.ok(), `${method} ${pathName} failed: ${response.status()} ${text.slice(0, 300)}`);
  return text.length > 0 ? JSON.parse(text) : null;
}

async function insertAccount(request, token, { status, ...row }) {
  const [created] = await api(request, "POST", "/rest/v1/accounts", token, [{ user_id: OWNER_ID, include_in_assets: true, ...row }]);
  if (status) await api(request, "PATCH", `/rest/v1/accounts?id=eq.${created.id}`, token, { status });
  return created.id;
}

function drawer(page) {
  return page.getByRole("dialog");
}

// The Accounts list's row for one account, by its name.
function rowLink(page, name) {
  return page.locator("a.account-workspace-row", { hasText: name });
}

async function shot(page, name, viewport) {
  // The drawer's entrance animation takes 180ms (sheet on phone); a shot taken during it shows the sheet part-way in.
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(process.env.FAYLO_233_SHOTS, `${name}-${viewport.width}.png`) });
}

test("seed: six synthetic accounts through the API (one archived, one in VND, one gold, one investment)", async ({ request }) => {
  const token = await authorised();
  const opened = tokyoDate(-60);
  state.firstBank = await insertAccount(request, token, { name: "First bank", account_kind: "bank", currency_code: "JPY", opening_balance: "500000", opening_as_of: opened });
  state.cashBox = await insertAccount(request, token, { name: "Cash box", account_kind: "cash", currency_code: "JPY", opening_balance: "20000", opening_as_of: opened });
  state.testFund = await insertAccount(request, token, { name: "Test fund", account_kind: "investment", currency_code: "JPY", opening_balance: "100000", opening_as_of: opened });
  state.testGold = await insertAccount(request, token, { name: "Test gold", account_kind: "gold", currency_code: "JPY", opening_balance: "0", opening_as_of: opened });
  state.secondBank = await insertAccount(request, token, { name: "Second bank", account_kind: "bank", currency_code: "VND", opening_balance: "10000000", opening_as_of: opened });
  state.closedBank = await insertAccount(request, token, { name: "Closed bank", account_kind: "bank", currency_code: "JPY", opening_balance: "100000", opening_as_of: opened, status: "archived" });
  state.token = token;
});

test("shots: the default tiles, the drawers and the category picker's money group at 1440×900 and 390×844", async ({ page }) => {
  test.skip(!process.env.FAYLO_233_SHOTS, "set FAYLO_233_SHOTS to a folder to save the shots");
  test.skip(!state.firstBank, "the seed test must run first");
  await mkdir(process.env.FAYLO_233_SHOTS, { recursive: true });
  const tiles = [["first-bank", "First bank"], ["cash-box", "Cash box"], ["test-fund", "Test fund"], ["test-gold", "Test gold"], ["second-bank", "Second bank"], ["closed-bank", "Closed bank"]];

  for (const viewport of [DESKTOP, PHONE]) {
    await page.setViewportSize(viewport);
    await page.goto("/accounts");
    await page.waitForLoadState("networkidle");
    await expect(page.getByRole("heading", { name: "Accounts", exact: true, level: 1 })).toBeVisible();
    await page.locator("details#archived > summary").click();
    await shot(page, "list-default", viewport);
    for (const [slug, name] of tiles) {
      await rowLink(page, name).locator(".account-tile").screenshot({ path: path.join(process.env.FAYLO_233_SHOTS, `tile-${slug}-${viewport.width}.png`) });
    }

    await page.goto(`/accounts?selected=${state.firstBank}&edit=1`);
    await page.waitForLoadState("networkidle");
    await drawer(page).getByLabel("Account name", { exact: true }).scrollIntoViewIfNeeded();
    await shot(page, "drawer-settings", viewport);

    await page.goto("/accounts?create=account");
    await page.waitForLoadState("networkidle");
    await expect(drawer(page).getByRole("heading", { name: "Add an account", exact: true })).toBeVisible();
    await shot(page, "drawer-add", viewport);

    await page.goto("/categories?create=category");
    await page.waitForLoadState("networkidle");
    const category = page.getByRole("dialog", { name: "Add category", exact: true });
    await expect(category).toBeVisible();
    // The money group is "Money" before #233 and "Accounts & money" after it.
    await category.locator(".ip-group-head", { hasText: /^(Money|Accounts & money) \d+ icons$/ }).click();
    await shot(page, "category-picker-money", viewport);
  }
});

// The after-only states (6.4): they need the tile button, so the old code skips them. The choices are stored through the API
// only after the default shots above have been taken.
test("shots: chosen tiles and the open pickers, after the change, at 1440×900 and 390×844", async ({ page, request }) => {
  test.skip(!process.env.FAYLO_233_SHOTS, "set FAYLO_233_SHOTS to a folder to save the shots");
  test.skip(!state.firstBank, "the seed test must run first");
  await page.setViewportSize(DESKTOP);
  await page.goto("/accounts?create=account");
  await page.waitForLoadState("networkidle");
  const hasTileButton = await drawer(page).getByRole("button", { name: "Icon and colour", exact: true }).count();
  test.skip(hasTileButton === 0, "the tile button exists after the change only");

  await api(request, "PATCH", `/rest/v1/accounts?id=eq.${state.firstBank}`, state.token, { icon: "landmark", tint: "indigo" });
  await api(request, "PATCH", `/rest/v1/accounts?id=eq.${state.secondBank}`, state.token, { icon: "piggy-bank", tint: "clay" });
  await api(request, "PATCH", `/rest/v1/accounts?id=eq.${state.cashBox}`, state.token, { tint: "gold" });

  for (const viewport of [DESKTOP, PHONE]) {
    await page.setViewportSize(viewport);
    await page.goto("/accounts");
    await page.waitForLoadState("networkidle");
    await page.locator("details#archived > summary").click();
    await shot(page, "list-chosen", viewport);

    await page.goto(`/accounts?selected=${state.firstBank}`);
    await page.waitForLoadState("networkidle");
    await shot(page, "drawer-header-chosen", viewport);

    await page.goto(`/accounts?selected=${state.firstBank}&edit=1`);
    await page.waitForLoadState("networkidle");
    await drawer(page).getByRole("button", { name: "Icon and colour", exact: true }).click();
    await expect(drawer(page).locator(".account-tile-panel")).toBeVisible();
    await shot(page, "drawer-settings-picker", viewport);
    await drawer(page).locator(".account-tile-panel-actions").scrollIntoViewIfNeeded();
    await shot(page, "drawer-settings-picker-colours", viewport);

    await page.goto("/accounts?create=account");
    await page.waitForLoadState("networkidle");
    await drawer(page).getByRole("button", { name: "Icon and colour", exact: true }).click();
    await expect(drawer(page).locator(".account-tile-panel")).toBeVisible();
    await shot(page, "drawer-add-picker", viewport);
  }
});

test("19: a choice that arrives after the form opened survives a rename (F1)", async ({ page, request }) => {
  test.skip(!state.testFund, "the seed test must run first");
  await page.setViewportSize(DESKTOP);
  await page.goto(`/accounts?selected=${state.testFund}&edit=1`);
  await page.waitForLoadState("networkidle");
  const name = drawer(page).getByLabel("Account name", { exact: true });
  await expect(name).toHaveValue("Test fund");
  // The choice is saved elsewhere (another tab) after this form opened with none. The owner then follows a link inside the
  // drawer: the page data refreshes and the settings form stays mounted.
  await api(request, "PATCH", `/rest/v1/accounts?id=eq.${state.testFund}`, state.token, { icon: "vault", tint: "pink" });
  try {
    await drawer(page).getByRole("link", { name: "Add invested so far", exact: true }).click();
    await page.waitForURL((url) => url.searchParams.get("invested") === "1", { timeout: 30_000 });
    await expect(drawer(page).locator(".app-drawer-head .account-tile")).toHaveAttribute("data-tint", "pink");
    await expect(drawer(page).locator(".app-drawer-head .account-tile svg[data-icon='vault']")).toHaveCount(1);
    await name.fill("Test fund renamed");
    await drawer(page).getByRole("button", { name: "Save account changes", exact: true }).click();
    await page.waitForURL((url) => url.searchParams.get("notice") === "saved" && !url.searchParams.has("listScroll"), { timeout: 30_000 });
    const [row] = await api(request, "GET", `/rest/v1/accounts?id=eq.${state.testFund}&select=name,icon,tint`, state.token);
    expect(row).toEqual({ name: "Test fund renamed", icon: "vault", tint: "pink" });
  } finally {
    await api(request, "PATCH", `/rest/v1/accounts?id=eq.${state.testFund}`, state.token, { name: "Test fund", icon: null, tint: null });
  }
});

// Where a box sits, in CSS pixels from the top of the viewport.
async function boxOf(locator) {
  const box = await locator.boundingBox();
  assert.ok(box, "the element has a box");
  return { top: Math.round(box.y), bottom: Math.round(box.y + box.height) };
}

// Presses Tab until a colour swatch of the open picker has focus; returns its box.
async function tabToSwatch(page) {
  for (let presses = 0; presses < 40; presses += 1) {
    await page.keyboard.press("Tab");
    const onSwatch = await page.evaluate(() => document.activeElement?.classList.contains("colour-swatch") ?? false);
    if (onSwatch) return page.evaluate(() => {
      const rect = document.activeElement.getBoundingClientRect();
      return { top: Math.round(rect.top), bottom: Math.round(rect.bottom) };
    });
  }
  throw new Error("no colour swatch was reached by Tab");
}

test("20: on a phone the open picker is on screen and its colours can be reached (F2)", async ({ page }) => {
  test.skip(!state.firstBank, "the seed test must run first");
  await page.setViewportSize(PHONE);
  await page.goto(`/accounts?selected=${state.firstBank}&edit=1`);
  await page.waitForLoadState("networkidle");
  const form = drawer(page).locator("form.account-settings-form");
  await drawer(page).getByRole("button", { name: "Icon and colour", exact: true }).click();
  await expect(drawer(page).locator(".account-tile-panel")).toBeVisible();

  const head = await boxOf(drawer(page).locator(".app-drawer-head"));
  const actions = await boxOf(form.locator(".transaction-drawer-actions"));
  const tileButton = await boxOf(drawer(page).getByRole("button", { name: "Icon and colour", exact: true }));
  const search = await boxOf(drawer(page).getByPlaceholder("Search icons"));
  console.log(`F2 before reach: head bottom ${head.bottom}, tile button ${tileButton.top}-${tileButton.bottom}, search ${search.top}-${search.bottom}, action row top ${actions.top}`);
  for (const box of [tileButton, search]) {
    expect(box.top).toBeGreaterThanOrEqual(head.bottom);
    expect(box.bottom).toBeLessThanOrEqual(actions.top);
  }

  // A colour is picked first, so Use default is enabled; every control must then be reachable (not behind the row).
  await drawer(page).locator(".account-tile-panel .colour-swatch").first().click();
  const lastSwatch = drawer(page).locator(".account-tile-panel .colour-swatch").last();
  await lastSwatch.scrollIntoViewIfNeeded();
  await lastSwatch.click({ trial: true });
  const useDefault = drawer(page).getByRole("button", { name: "Use default", exact: true });
  await useDefault.scrollIntoViewIfNeeded();
  await useDefault.click({ trial: true });
  const done = drawer(page).getByRole("button", { name: "Done", exact: true });
  await done.scrollIntoViewIfNeeded();
  await done.click({ trial: true });

  // Keyboard: from Search icons, Tab reaches a swatch whose bottom is at or above the action row.
  await drawer(page).getByPlaceholder("Search icons").focus();
  const focused = await tabToSwatch(page);
  console.log(`F2 keyboard: swatch ${focused.top}-${focused.bottom}, action row top ${actions.top}`);
  expect(focused.bottom).toBeLessThanOrEqual(actions.top);

  // Leave the form as it was: Cancel restores the stored tile.
  await drawer(page).getByRole("button", { name: "Cancel", exact: true }).click();
});

test("20: the same on a phone in Add account", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.goto("/accounts?create=account");
  await page.waitForLoadState("networkidle");
  await drawer(page).getByRole("button", { name: "Icon and colour", exact: true }).click();
  await expect(drawer(page).locator(".account-tile-panel")).toBeVisible();
  await drawer(page).locator(".account-tile-panel .colour-swatch").first().click();
  for (const locator of [drawer(page).locator(".account-tile-panel .colour-swatch").last(), drawer(page).getByRole("button", { name: "Use default", exact: true }), drawer(page).getByRole("button", { name: "Done", exact: true })]) {
    await locator.scrollIntoViewIfNeeded();
    await locator.click({ trial: true });
  }
});

// ---- Phase B browser tests (section 6.3 of the plan, as the review corrects them). Names are the neutral fixtures. ----

const tileButton = (page) => drawer(page).getByRole("button", { name: "Icon and colour", exact: true });
const headerTile = (page) => drawer(page).locator(".app-drawer-head .account-tile");
const rowTile = (page, name) => rowLink(page, name).locator(".account-tile");
const doneButton = (page) => drawer(page).getByRole("button", { name: "Done", exact: true });
const saveButton = (page) => drawer(page).getByRole("button", { name: "Save account changes", exact: true });
const DISCARD_QUESTION = "Discard your unsaved changes and continue?";

// Records every dialog. `answer` decides how the next one is closed: dismiss (stay) or accept (leave).
function recordDialogs(page) {
  const seen = { messages: [], answer: "dismiss" };
  page.on("dialog", (dialog) => {
    seen.messages.push(dialog.message());
    if (seen.answer === "accept") dialog.accept();
    else dialog.dismiss();
  });
  return seen;
}

async function openPanel(page) {
  await tileButton(page).click();
  await expect(drawer(page).locator(".account-tile-panel")).toBeVisible();
}

async function pickIcon(page, key) {
  await drawer(page).locator(`.account-tile-panel [data-icon-pick="${key}"]`).click();
}

async function pickColour(page, tint) {
  await drawer(page).locator(`.account-tile-panel [data-swatch="${tint}"]`).click();
}

async function gotoSettings(page, id) {
  await page.goto(`/accounts?selected=${id}&edit=1`);
  await page.waitForLoadState("networkidle");
  await expect(drawer(page).getByLabel("Account name", { exact: true })).toBeVisible();
}

// The saved URL carries listScroll until the frame has restored the list's position and removed it with a second navigation.
// A key pressed before that would race with it, so the save counts as settled only when listScroll is gone.
async function saveSettings(page) {
  await saveButton(page).click();
  await page.waitForURL((url) => url.searchParams.get("notice") === "saved" && !url.searchParams.has("listScroll"), { timeout: 30_000 });
}

async function storedChoice(request, id) {
  const [row] = await api(request, "GET", `/rest/v1/accounts?id=eq.${id}&select=icon,tint`, state.token);
  return row;
}

async function setChoice(request, id, choice) {
  await api(request, "PATCH", `/rest/v1/accounts?id=eq.${id}`, state.token, choice);
}

// The computed colour a token resolves to, read from a probe element so it is compared as the browser paints it.
async function tokenColour(page, variable, property) {
  return page.evaluate(([name, prop]) => {
    const probe = document.createElement("span");
    probe.style[prop] = `var(${name})`;
    document.body.append(probe);
    const value = getComputedStyle(probe)[prop];
    probe.remove();
    return value;
  }, [variable, property]);
}

test("T1 default tiles: the six rows are automatic, at both sizes", async ({ page }) => {
  for (const viewport of [DESKTOP, PHONE]) {
    await page.setViewportSize(viewport);
    await page.goto("/accounts");
    await page.waitForLoadState("networkidle");
    await page.locator("details#archived > summary").click();
    for (const [name, tint] of [["First bank", "blue"], ["Cash box", "green"], ["Test fund", "teal"], ["Test gold", "neutral"], ["Second bank", "violet"], ["Closed bank", "neutral"]]) {
      await expect(rowTile(page, name)).toHaveAttribute("data-tint", tint);
      expect(await rowTile(page, name).locator("svg[data-icon]").count(), name).toBe(0);
    }
  }
});

test("T2 Add account starts automatic and follows the type and the currency, at both sizes", async ({ page }) => {
  // Changing the type dirties the form, so the next page load asks; the question is accepted.
  recordDialogs(page).answer = "accept";
  for (const viewport of [DESKTOP, PHONE]) {
    await page.setViewportSize(viewport);
    await page.goto("/accounts?create=account");
    await page.waitForLoadState("networkidle");
    const tile = tileButton(page).locator(".account-tile");
    const kind = drawer(page).locator("#account-kind");
    await expect(tile).toHaveAttribute("data-tint", "blue");
    await kind.selectOption("cash");
    await expect(tile).toHaveAttribute("data-tint", "green");
    await kind.selectOption("investment");
    await expect(tile).toHaveAttribute("data-tint", "teal");
    await kind.selectOption("gold");
    await expect(tile).toHaveAttribute("data-tint", "neutral");
    await kind.selectOption("bank");
    await drawer(page).locator("#account-currency").selectOption("VND");
    await expect(tile).toHaveAttribute("data-tint", "violet");
    await drawer(page).locator("#account-currency").selectOption("JPY");
    await expect(tile).toHaveAttribute("data-tint", "blue");
  }
});

test("T3 Add account saves a chosen icon and colour, and the tile stays after the type changes", async ({ page, request }) => {
  for (const viewport of [DESKTOP, PHONE]) {
    const name = `Picked ${viewport.width}`;
    await page.setViewportSize(viewport);
    await page.goto("/accounts?create=account");
    await page.waitForLoadState("networkidle");
    await drawer(page).getByLabel("Account name", { exact: true }).fill(name);
    await openPanel(page);
    await pickIcon(page, "vault");
    await pickColour(page, "pink");
    await doneButton(page).click();
    await drawer(page).locator("#account-kind").selectOption("cash");
    await expect(tileButton(page).locator(".account-tile svg[data-icon='vault']")).toHaveCount(1);
    await expect(tileButton(page).locator(".account-tile")).toHaveAttribute("data-tint", "pink");
    await drawer(page).locator("#opening-balance").fill("1000");
    await drawer(page).getByRole("button", { name: "Create account", exact: true }).click();
    await page.waitForURL((url) => url.searchParams.get("notice") === "created");
    const [created] = await api(request, "GET", `/rest/v1/accounts?name=eq.${encodeURIComponent(name)}&select=icon,tint`, state.token);
    expect(created).toEqual({ icon: "vault", tint: "pink" });
    await expect(headerTile(page).locator("svg[data-icon='vault']")).toHaveCount(1);
    await expect(headerTile(page)).toHaveAttribute("data-tint", "pink");
    await expect(rowTile(page, name).locator("svg[data-icon='vault']")).toHaveCount(1);
    await expect(rowTile(page, name)).toHaveAttribute("data-tint", "pink");
  }
});

test("T4 Add account without opening the picker saves no choice", async ({ page, request }) => {
  await page.setViewportSize(DESKTOP);
  await page.goto("/accounts?create=account");
  await page.waitForLoadState("networkidle");
  await drawer(page).getByLabel("Account name", { exact: true }).fill("Plain bank");
  await drawer(page).locator("#opening-balance").fill("1000");
  await drawer(page).getByRole("button", { name: "Create account", exact: true }).click();
  await page.waitForURL((url) => url.searchParams.get("notice") === "created");
  const [created] = await api(request, "GET", `/rest/v1/accounts?name=eq.${encodeURIComponent("Plain bank")}&select=icon,tint`, state.token);
  expect(created).toEqual({ icon: null, tint: null });
  await expect(rowTile(page, "Plain bank").locator("svg[data-icon]")).toHaveCount(0);
});

test("T5 the picker: Accounts & money first and open, no Most used, ten colours, Use default disabled", async ({ page }) => {
  for (const viewport of [DESKTOP, PHONE]) {
    await page.setViewportSize(viewport);
    await page.goto("/accounts?create=account");
    await page.waitForLoadState("networkidle");
    await expect(tileButton(page)).toHaveAttribute("aria-expanded", "false");
    await openPanel(page);
    const panel = drawer(page).locator(".account-tile-panel");
    const heads = panel.locator(".ip-group-head");
    await expect(heads).toHaveCount(11);
    await expect(heads.first()).toHaveAttribute("aria-expanded", "true");
    await expect(heads.first()).toContainText("Accounts & money");
    await expect(heads.first()).toContainText("26 icons");
    await expect(panel).not.toContainText("Most used");
    await expect(panel.locator("[aria-pressed='true']")).toHaveCount(0);
    await expect(panel.locator(".colour-swatch")).toHaveCount(10);
    await expect(drawer(page).getByRole("button", { name: "Use default", exact: true })).toBeDisabled();
    await doneButton(page).click();
  }
});

test("T6 an icon and a colour are chosen independently", async ({ page, request }) => {
  for (const viewport of [DESKTOP, PHONE]) {
    await page.setViewportSize(viewport);
    try {
      await gotoSettings(page, state.secondBank);
      await openPanel(page);
      await pickColour(page, "gold");
      await doneButton(page).click();
      await saveSettings(page);
      await expect(headerTile(page)).toHaveAttribute("data-tint", "gold");
      expect(await headerTile(page).locator("svg[data-icon]").count()).toBe(0);
      expect(await storedChoice(request, state.secondBank)).toEqual({ icon: null, tint: "gold" });

      await setChoice(request, state.secondBank, { tint: null });
      await gotoSettings(page, state.secondBank);
      await openPanel(page);
      await pickIcon(page, "landmark");
      await doneButton(page).click();
      await saveSettings(page);
      await expect(headerTile(page).locator("svg[data-icon='landmark']")).toHaveCount(1);
      await expect(headerTile(page)).toHaveAttribute("data-tint", "violet");
      expect(await storedChoice(request, state.secondBank)).toEqual({ icon: "landmark", tint: null });
    } finally {
      await setChoice(request, state.secondBank, { icon: null, tint: null });
    }
  }
});

test("T7 Use default clears the icon and the colour together", async ({ page, request }) => {
  for (const viewport of [DESKTOP, PHONE]) {
    await page.setViewportSize(viewport);
    try {
      await setChoice(request, state.firstBank, { icon: "coins", tint: "sky" });
      await gotoSettings(page, state.firstBank);
      await openPanel(page);
      await drawer(page).getByRole("button", { name: "Use default", exact: true }).click();
      await expect(drawer(page).locator(".account-tile-panel")).toHaveCount(0);
      await expect(tileButton(page)).toBeFocused();
      await expect(tileButton(page).locator(".account-tile")).toHaveAttribute("data-tint", "blue");
      expect(await tileButton(page).locator(".account-tile svg[data-icon]").count()).toBe(0);
      expect(await storedChoice(request, state.firstBank)).toEqual({ icon: "coins", tint: "sky" });
      await saveSettings(page);
      expect(await storedChoice(request, state.firstBank)).toEqual({ icon: null, tint: null });
    } finally {
      await setChoice(request, state.firstBank, { icon: null, tint: null });
    }
  }
});

test("T8 an archived account keeps its stored choice and shows the neutral archive tile", async ({ page, request }) => {
  const id = await insertAccount(request, state.token, { name: "Third fund", account_kind: "investment", currency_code: "JPY", opening_balance: "100000", opening_as_of: tokyoDate(-60), icon: "vault", tint: "pink", status: "archived" });
  for (const viewport of [DESKTOP, PHONE]) {
    await page.setViewportSize(viewport);
    await page.goto("/accounts");
    await page.waitForLoadState("networkidle");
    await page.locator("details#archived > summary").click();
    await expect(rowTile(page, "Third fund")).toHaveAttribute("data-tint", "neutral");
    expect(await rowTile(page, "Third fund").locator("svg[data-icon]").count()).toBe(0);
    await page.goto(`/accounts?selected=${id}`);
    await page.waitForLoadState("networkidle");
    await expect(headerTile(page)).toHaveAttribute("data-tint", "neutral");
    expect(await headerTile(page).locator("svg[data-icon]").count()).toBe(0);
    await expect(tileButton(page)).toHaveCount(0);
  }
  expect(await storedChoice(request, id)).toEqual({ icon: "vault", tint: "pink" });
});

test("T9 keyboard: Enter opens the picker, arrows move within it, Escape closes only the picker", async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await page.goto("/accounts?create=account");
  await page.waitForLoadState("networkidle");
  const tile = tileButton(page);
  await tile.focus();
  await page.keyboard.press("Enter");
  await expect(tile).toHaveAttribute("aria-expanded", "true");
  await drawer(page).locator(".account-tile-panel [data-icon-pick='landmark']").focus();
  await page.keyboard.press("ArrowRight");
  const wallet = drawer(page).locator(".account-tile-panel [data-icon-pick='wallet']");
  await expect(wallet).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(wallet).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Escape");
  await expect(tile).toHaveAttribute("aria-expanded", "false");
  await expect(tile).toBeFocused();
  await expect(drawer(page)).toBeVisible();
  // Reopened, the bank's automatic blue is selected, so ArrowRight selects the next colour in order: indigo.
  await tile.focus();
  await page.keyboard.press("Enter");
  await drawer(page).locator(".account-tile-panel [data-swatch='blue']").focus();
  await page.keyboard.press("ArrowRight");
  await expect(drawer(page).locator(".account-tile-panel [data-swatch='indigo']")).toHaveAttribute("aria-checked", "true");
  await expect(drawer(page)).toBeVisible();
});

// Opens an account's settings from the Accounts list by a click, so the drawer is reached by an in-app navigation and
// browser Back is a same-document step (the guard's case), not a new document.
async function openSettingsFromList(page, name) {
  await page.goto("/accounts");
  await page.waitForLoadState("networkidle");
  await rowLink(page, name).click();
  const settings = drawer(page).getByRole("button", { name: "Account settings", exact: true });
  await expect(settings).toBeVisible();
  if ((await settings.getAttribute("aria-expanded")) === "false") await settings.click();
  await expect(drawer(page).getByLabel("Account name", { exact: true })).toBeVisible();
}

test("T10 unsaved changes: Escape and Back ask once and a dismissed question keeps the pick", async ({ page }) => {
  const dialogs = recordDialogs(page);
  for (const viewport of [DESKTOP, PHONE]) {
    await page.setViewportSize(viewport);
    await page.goto("/accounts?create=account");
    await page.waitForLoadState("networkidle");
    await openPanel(page);
    await pickIcon(page, "landmark");
    await doneButton(page).click();
    await page.keyboard.press("Escape");
    await expect.poll(() => dialogs.messages.length).toBe(1);
    expect(dialogs.messages[0]).toBe(DISCARD_QUESTION);
    await expect(drawer(page)).toBeVisible();
    await expect(tileButton(page).locator(".account-tile svg[data-icon='landmark']")).toHaveCount(1);
    dialogs.answer = "accept";
    await drawer(page).getByRole("button", { name: "Close", exact: true }).click();
    await page.waitForURL((url) => !url.searchParams.has("create"));
    dialogs.answer = "dismiss";
    dialogs.messages.length = 0;

    await openSettingsFromList(page, "First bank");
    await openPanel(page);
    await pickIcon(page, "landmark");
    await doneButton(page).click();
    await page.keyboard.press("Escape");
    await expect.poll(() => dialogs.messages.length).toBe(1);
    expect(dialogs.messages[0]).toBe(DISCARD_QUESTION);
    await expect(drawer(page)).toBeVisible();
    await expect(tileButton(page).locator(".account-tile svg[data-icon='landmark']")).toHaveCount(1);
    dialogs.messages.length = 0;
    await page.evaluate(() => history.back());
    await expect.poll(() => dialogs.messages.length).toBe(1);
    expect(dialogs.messages[0]).toBe(DISCARD_QUESTION);
    await expect.poll(() => new URL(page.url()).searchParams.get("selected")).toBe(state.firstBank);
    await drawer(page).getByRole("button", { name: "Cancel", exact: true }).click();
    dialogs.messages.length = 0;
  }
});

test("T10b unsaved changes, colour only: Escape, Close and Back each ask once; after Save, Escape asks nothing", async ({ page, request }) => {
  try {
    await page.setViewportSize(DESKTOP);
    const dialogs = recordDialogs(page);
    await openSettingsFromList(page, "First bank");
    await openPanel(page);
    await pickColour(page, "pink");
    await doneButton(page).click();

    await page.keyboard.press("Escape");
    await expect.poll(() => dialogs.messages.length).toBe(1);
    expect(dialogs.messages[0]).toBe(DISCARD_QUESTION);
    await expect.poll(() => new URL(page.url()).searchParams.get("selected")).toBe(state.firstBank);
    await expect(tileButton(page).locator(".account-tile")).toHaveAttribute("data-tint", "pink");

    dialogs.messages.length = 0;
    await drawer(page).getByRole("button", { name: "Close", exact: true }).click();
    await expect.poll(() => dialogs.messages.length).toBe(1);
    expect(dialogs.messages[0]).toBe(DISCARD_QUESTION);
    await expect(drawer(page)).toBeVisible();
    await expect(tileButton(page).locator(".account-tile")).toHaveAttribute("data-tint", "pink");

    dialogs.messages.length = 0;
    await page.evaluate(() => history.back());
    await expect.poll(() => dialogs.messages.length).toBe(1);
    expect(dialogs.messages[0]).toBe(DISCARD_QUESTION);
    await expect.poll(() => new URL(page.url()).searchParams.get("selected")).toBe(state.firstBank);

    dialogs.messages.length = 0;
    await saveSettings(page);
    expect(await storedChoice(request, state.firstBank)).toEqual({ icon: null, tint: "pink" });
    await page.keyboard.press("Escape");
    await expect.poll(() => new URL(page.url()).searchParams.has("selected"), { timeout: 10_000 }).toBe(false);
    await expect(drawer(page)).toHaveCount(0);
    expect(dialogs.messages).toEqual([]);
  } finally {
    await setChoice(request, state.firstBank, { icon: null, tint: null });
  }
});

test("T11 Cancel in settings closes the picker and restores the stored tile; Escape then asks nothing", async ({ page }) => {
  const dialogs = recordDialogs(page);
  for (const viewport of [DESKTOP, PHONE]) {
    await page.setViewportSize(viewport);
    await gotoSettings(page, state.firstBank);
    await openPanel(page);
    await pickIcon(page, "landmark");
    await drawer(page).getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(drawer(page).locator(".account-tile-panel")).toHaveCount(0);
    await expect(tileButton(page)).toHaveAttribute("aria-expanded", "false");
    expect(await tileButton(page).locator(".account-tile svg[data-icon]").count()).toBe(0);
    await expect(tileButton(page).locator(".account-tile")).toHaveAttribute("data-tint", "blue");
    await page.keyboard.press("Escape");
    await page.waitForURL((url) => !url.searchParams.has("selected"));
    expect(dialogs.messages.length).toBe(0);
  }
});

test("T12 search finds icons by name, and typing or closing asks nothing", async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  const dialogs = recordDialogs(page);
  const posts = [];
  page.on("request", (request) => { if (request.method() === "POST") posts.push(request.url()); });
  await page.goto("/accounts?create=account");
  await page.waitForLoadState("networkidle");
  await openPanel(page);
  const search = drawer(page).getByPlaceholder("Search icons");
  await search.fill("bank");
  await expect(drawer(page).locator(".account-tile-panel [data-icon-pick='landmark']")).toBeVisible();
  await search.press("Enter");
  expect(posts).toEqual([]);
  await search.fill("landmark");
  await expect(drawer(page).locator(".account-tile-panel [data-icon-pick='landmark']")).toBeVisible();
  await search.fill("income");
  await expect(drawer(page).locator(".account-tile-panel [data-icon-pick='wallet']")).toBeVisible();
  await search.fill("");
  await drawer(page).getByRole("button", { name: "Close", exact: true }).click();
  await page.waitForURL((url) => !url.searchParams.has("create"));
  expect(dialogs.messages).toEqual([]);
});

test("T13 a pick keeps the drawer's scroll position and the picked button keeps the focus", async ({ page }) => {
  // A pick leaves the form changed, so the next page load asks; the question is accepted.
  recordDialogs(page).answer = "accept";
  for (const viewport of [DESKTOP, PHONE]) {
    await page.setViewportSize(viewport);
    await page.goto("/accounts?create=account");
    await page.waitForLoadState("networkidle");
    await openPanel(page);
    const travel = drawer(page).locator(".account-tile-panel .ip-group").filter({ has: page.locator(".ip-group-head", { hasText: "Travel" }) });
    await travel.locator(".ip-group-head").click();
    const body = drawer(page).locator(".app-drawer-body");
    await body.evaluate((element) => { element.scrollTop = 120; });
    const before = await body.evaluate((element) => element.scrollTop);
    const pick = travel.locator("[data-icon-pick]").nth(2);
    await pick.click();
    await expect(pick).toBeFocused();
    expect(await body.evaluate((element) => element.scrollTop)).toBe(before);
    await doneButton(page).click();
  }
});

test("T14 untouched fields are not overwritten: a rename, a net worth switch, then only the colour", async ({ page, request }) => {
  await page.setViewportSize(DESKTOP);
  try {
    await setChoice(request, state.firstBank, { icon: "vault", tint: "pink" });
    await gotoSettings(page, state.firstBank);
    await drawer(page).getByLabel("Account name", { exact: true }).fill("First bank renamed");
    await saveSettings(page);
    expect(await storedChoice(request, state.firstBank)).toEqual({ icon: "vault", tint: "pink" });

    await drawer(page).getByRole("switch", { name: "Include in net worth" }).click();
    await page.waitForURL((url) => url.searchParams.get("notice") === "excluded");
    await drawer(page).getByRole("switch", { name: "Include in net worth" }).click();
    await page.waitForURL((url) => url.searchParams.get("notice") === "included");
    expect(await storedChoice(request, state.firstBank)).toEqual({ icon: "vault", tint: "pink" });

    const settings = drawer(page).getByRole("button", { name: "Account settings", exact: true });
    if ((await settings.getAttribute("aria-expanded")) === "false") await settings.click();
    await openPanel(page);
    await pickColour(page, "gold");
    await doneButton(page).click();
    await saveSettings(page);
    expect(await storedChoice(request, state.firstBank)).toEqual({ icon: "vault", tint: "gold" });
  } finally {
    await setChoice(request, state.firstBank, { name: "First bank", include_in_assets: true, icon: null, tint: null });
  }
});

test("T15 sizes: the tile button, the icon cells, Use default and Done are 44 px high and nothing scrolls sideways", async ({ page }) => {
  for (const viewport of [PHONE, { width: 320, height: 640 }]) {
    await page.setViewportSize(viewport);
    await page.goto("/accounts?create=account");
    await page.waitForLoadState("networkidle");
    await openPanel(page);
    const tall = async (locator) => (await locator.boundingBox()).height >= 44;
    expect(await tall(tileButton(page))).toBe(true);
    const cells = drawer(page).locator(".account-tile-panel .ip-grid [data-icon-pick]");
    const count = await cells.count();
    expect(count).toBe(26);
    for (let index = 0; index < count; index += 1) expect(await tall(cells.nth(index)), `cell ${index}`).toBe(true);
    expect(await tall(drawer(page).getByRole("button", { name: "Use default", exact: true }))).toBe(true);
    expect(await tall(doneButton(page))).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    expect(await drawer(page).locator(".app-drawer-body").evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    await doneButton(page).click();
  }
});

test("T16 the ten colours paint the tile button with the tokens of the category tiles", async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await page.goto("/accounts?create=account");
  await page.waitForLoadState("networkidle");
  await openPanel(page);
  const cases = [
    ["neutral", "--color-chip-neutral", "--color-chip-neutral-ink"],
    ["clay", "--color-tint-clay-bg", "--color-tint-clay"],
    ["gold", "--color-tint-gold-bg", "--color-tint-gold"],
    ["green", "--color-tint-green-bg", "--color-tint-green"],
    ["teal", "--color-tint-teal-bg", "--color-tint-teal"],
    ["sky", "--color-tint-sky-bg", "--color-tint-sky"],
    ["blue", "--color-tint-blue-bg", "--color-tint-blue"],
    ["indigo", "--color-tint-indigo-bg", "--color-tint-indigo"],
    ["violet", "--color-tint-violet-bg", "--color-tint-violet"],
    ["pink", "--color-tint-pink-bg", "--color-tint-pink"],
  ];
  for (const [tint, bg, ink] of cases) {
    await pickColour(page, tint);
    const tile = tileButton(page).locator(".account-tile");
    await expect(tile).toHaveAttribute("data-tint", tint);
    const painted = await tile.evaluate((element) => {
      const style = getComputedStyle(element);
      return { background: style.backgroundColor, ink: style.color };
    });
    expect(painted.background, tint).toBe(await tokenColour(page, bg, "backgroundColor"));
    expect(painted.ink, tint).toBe(await tokenColour(page, ink, "color"));
  }
});

test("T17 elsewhere nothing changes: no account tile on the dashboard or the transactions list, and only the account chooser's on the add transaction page", async ({ page, request }) => {
  try {
    await setChoice(request, state.firstBank, { icon: "vault", tint: "pink" });
    await page.setViewportSize(DESKTOP);
    for (const href of ["/", "/transactions"]) {
      await page.goto(href);
      await page.waitForLoadState("networkidle");
      await expect(page.locator(".account-tile")).toHaveCount(0);
    }
    // #234 (decision 10 of #233): the closed account chooser shows the chosen row's tile. There is no other tile on the page.
    await page.goto("/transactions/new");
    await page.waitForLoadState("networkidle");
    await expect(page.locator(".ac-button > .account-tile")).toHaveCount(1);
    await expect(page.locator(".account-tile")).toHaveCount(1);
  } finally {
    await setChoice(request, state.firstBank, { icon: null, tint: null });
  }
});

test("T18 the server refuses an unknown icon or colour, from the form and by a direct request", async ({ page, request }) => {
  await page.setViewportSize(DESKTOP);
  // The refused form is changed, so the next page load asks; the question is accepted.
  recordDialogs(page).answer = "accept";
  try {
    await setChoice(request, state.firstBank, { icon: "vault", tint: "pink" });
    await gotoSettings(page, state.firstBank);
    await openPanel(page);
    await pickIcon(page, "coins");
    await doneButton(page).click();
    await page.evaluate(() => {
      const form = document.querySelector("form.account-settings-form");
      form.querySelector("input[name='icon']").value = "skull";
      form.requestSubmit();
    });
    await expect(drawer(page).locator("[data-refusal-message]")).toHaveText("Choose an icon from the list.");
    expect(await storedChoice(request, state.firstBank)).toEqual({ icon: "vault", tint: "pink" });

    await gotoSettings(page, state.firstBank);
    await openPanel(page);
    await pickColour(page, "gold");
    await doneButton(page).click();
    await page.evaluate(() => {
      const form = document.querySelector("form.account-settings-form");
      form.querySelector("input[name='tint']").value = "amber";
      form.requestSubmit();
    });
    await expect(drawer(page).locator("[data-refusal-message]")).toHaveText("Choose a colour from the list.");
    expect(await storedChoice(request, state.firstBank)).toEqual({ icon: "vault", tint: "pink" });

    for (const body of [{ icon: "skull" }, { tint: "amber" }]) {
      const response = await request.fetch(`${SUPABASE_URL}/rest/v1/accounts?id=eq.${state.firstBank}`, {
        method: "PATCH",
        headers: { apikey: PUBLISHABLE_KEY, Authorization: `Bearer ${state.token}`, "Content-Type": "application/json" },
        data: body,
      });
      expect(response.status()).toBe(400);
      expect((await response.json()).code).toBe("23514");
    }
  } finally {
    await setChoice(request, state.firstBank, { icon: null, tint: null });
  }
});

test("T21 the Categories picker is unchanged: Most used first, Accounts & money with 26 icons, search finds the wallet and the bank", async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await page.goto("/categories?create=category");
  await page.waitForLoadState("networkidle");
  const category = page.getByRole("dialog", { name: "Add category", exact: true });
  await expect(category).toBeVisible();
  const heads = category.locator(".ip-group-head");
  await expect(heads).toHaveCount(12);
  await expect(heads.first()).toContainText("Most used");
  await expect(heads.first()).toContainText("16 icons");
  await expect(heads.first()).toHaveAttribute("aria-expanded", "true");
  for (let index = 1; index < 12; index += 1) await expect(heads.nth(index)).toHaveAttribute("aria-expanded", "false");
  await expect(category.locator(".ip-group-head", { hasText: "Accounts & money" })).toContainText("26 icons");
  await category.getByLabel("Name", { exact: true }).fill("Food");
  await expect(category.locator(".ip-box [aria-pressed='true']")).toHaveCount(1);
  await expect(category.locator(".ip-box [data-icon-pick='fork'][aria-pressed='true']")).toHaveCount(1);
  await category.getByPlaceholder("Search icons").fill("income");
  await expect(category.locator("[data-icon-pick='wallet']")).toBeVisible();
  await category.getByPlaceholder("Search icons").fill("landmark");
  await expect(category.locator("[data-icon-pick='landmark']")).toBeVisible();
});
