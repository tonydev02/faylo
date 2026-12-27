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
  test.skip(!state.firstBank, "the seed test must run first");
  await page.setViewportSize(DESKTOP);
  await page.goto(`/accounts?selected=${state.firstBank}&edit=1`);
  await page.waitForLoadState("networkidle");
  await expect(drawer(page).getByLabel("Account name", { exact: true })).toHaveValue("First bank");
  // The stored choice arrives after the settings form has opened with none. The page data is refreshed by a client
  // navigation to the same drawer, which keeps the form mounted (a full load would remount it).
  await api(request, "PATCH", `/rest/v1/accounts?id=eq.${state.firstBank}`, state.token, { icon: "vault", tint: "pink" });
  try {
    await page.evaluate((href) => window.next.router.push(href), `/accounts?selected=${state.firstBank}&edit=1&notice=excluded`);
    await page.waitForURL((url) => url.searchParams.get("notice") === "excluded");
    await expect(drawer(page).locator(".app-drawer-head .account-tile")).toHaveAttribute("data-tint", "pink");
    await expect(drawer(page).locator(".app-drawer-head .account-tile svg[data-icon='vault']")).toHaveCount(1);
    await drawer(page).getByLabel("Account name", { exact: true }).fill("First bank renamed");
    await drawer(page).getByRole("button", { name: "Save account changes" }).click();
    await page.waitForURL((url) => url.searchParams.get("notice") === "saved");
    const [row] = await api(request, "GET", `/rest/v1/accounts?id=eq.${state.firstBank}&select=name,icon,tint`, state.token);
    expect(row).toEqual({ name: "First bank renamed", icon: "vault", tint: "pink" });
  } finally {
    await api(request, "PATCH", `/rest/v1/accounts?id=eq.${state.firstBank}`, state.token, { name: "First bank", include_in_assets: true, icon: null, tint: null });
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
