import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { AUTH_STATE_PATH } from "./constants.mjs";

// #137: Add account in the account drawer over the Accounts list (mockup artifacts/accounts/Accounts.html, state add-account)
// at 1440×900 and 390×844 (and 390×667 for the pinned action row). One serial flow over synthetic fixtures seeded through
// the REST API (local Supabase only). The list behind the drawer must keep its size and position.
const SUPABASE_URL = process.env.LOCAL_SUPABASE_URL ?? "";
const PUBLISHABLE_KEY = process.env.LOCAL_SUPABASE_PUBLISHABLE_KEY ?? "";
const OWNER_ID = process.env.FAYLO_BROWSER_TEST_OWNER_ID ?? "";
const SHOTS = path.join(os.homedir(), ".cache", "faylo-redesign-notes", "137-shots");
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const PHONE_SHORT = { width: 390, height: 667 };

test.describe.configure({ mode: "serial" });
test.use({ viewport: DESKTOP });

const state = {};
const consoleProblems = [];

test.beforeEach(({ page }) => {
  page.on("console", (message) => {
    if (message.type() === "error" || message.type() === "warning") consoleProblems.push(`${message.type()}: ${message.text()}`);
  });
  page.on("pageerror", (error) => consoleProblems.push(`pageerror: ${error.message}`));
});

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

function listRegion(page) {
  return page.getByRole("region", { name: "Accounts", exact: true });
}

async function openList(page, viewport = DESKTOP) {
  await page.setViewportSize(viewport);
  await page.goto("/accounts");
  await page.waitForLoadState("networkidle");
  await expect(page.getByRole("heading", { name: "Accounts", exact: true, level: 1 })).toBeVisible();
}

// The list's geometry and the page scroll, read after the drawer has finished its entrance animation.
async function listGeometry(page) {
  await page.waitForTimeout(350);
  const box = await page.locator(".master-detail-list").boundingBox();
  const scrollY = await page.evaluate(() => Math.round(window.scrollY));
  return { x: box?.x, y: box?.y, width: box?.width, height: box?.height, scrollY };
}

async function saveShot(page, name, viewport = DESKTOP) {
  await mkdir(SHOTS, { recursive: true });
  // The drawer's entrance animation takes 180ms (sheet on phone); a shot taken during it shows the sheet part-way in.
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(SHOTS, `${name}-${viewport.width}x${viewport.height}.png`) });
}

// The Add account form's controls, by their visible labels.
function field(page, label) {
  return drawer(page).getByLabel(label, { exact: true });
}

async function openAddAccount(page) {
  await page.getByRole("link", { name: "Add account", exact: true }).click();
  await expect(page).toHaveURL(/\/accounts\?create=account$/);
  await expect(drawer(page)).toBeVisible();
  await expect(drawer(page).getByRole("heading", { name: "Add an account", exact: true })).toBeVisible();
}

test("the fixture: two bank accounts and a cash account seeded through the API", async ({ request }) => {
  const token = await authorised();
  const opened = tokyoDate(-60);
  state.everydayId = await insertAccount(request, token, { name: "Everyday", account_kind: "bank", currency_code: "JPY", opening_balance: "842310", opening_as_of: opened });
  state.savingsId = await insertAccount(request, token, { name: "Savings", account_kind: "bank", currency_code: "JPY", opening_balance: "1200000", opening_as_of: opened });
  state.walletId = await insertAccount(request, token, { name: "Wallet", account_kind: "cash", currency_code: "JPY", opening_balance: "18500", opening_as_of: opened });
  state.token = token;
});

test("Add account opens the drawer and the list behind keeps its size and scroll (desktop)", async ({ page }) => {
  await openList(page);
  const before = await listGeometry(page);
  await openAddAccount(page);
  const after = await listGeometry(page);
  assert.deepEqual(after, before, "the list must not move or resize when the drawer opens");
  await saveShot(page, "add-bank-empty");
});

test("Escape and the close button return to the list (desktop)", async ({ page }) => {
  await openList(page);
  await openAddAccount(page);
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/\/accounts$/);
  await expect(drawer(page)).toBeHidden();
  await openAddAccount(page);
  await drawer(page).getByRole("button", { name: "Close", exact: true }).click();
  await expect(page).toHaveURL(/\/accounts$/);
  await expect(drawer(page)).toBeHidden();
});

test("old and deep links open the drawer: /accounts/new and ?create=account (desktop)", async ({ page }) => {
  await page.goto("/accounts/new");
  await expect(page).toHaveURL(/\/accounts\?create=account$/);
  await expect(drawer(page)).toBeVisible();
  await expect(drawer(page).getByRole("heading", { name: "Add an account", exact: true })).toBeVisible();
  await page.reload();
  await expect(drawer(page)).toBeVisible();
  await page.goto(`/accounts/${state.everydayId}`);
  await expect(page).toHaveURL(new RegExp(`/accounts\\?selected=${state.everydayId}$`));
  await expect(drawer(page).getByRole("heading", { name: "Everyday", exact: true })).toBeVisible();
});

test("a bank account saves in the drawer and appears in the list (desktop)", async ({ page }) => {
  await openList(page);
  await openAddAccount(page);
  await field(page, "Account name").fill("Bank 137");
  await field(page, "Opening balance (JPY)").fill("250000");
  await Promise.all([
    page.waitForURL(/notice=created/),
    drawer(page).getByRole("button", { name: "Create account", exact: true }).click(),
  ]);
  await expect(listRegion(page).getByRole("link", { name: /^Bank 137\b/ })).toContainText("Bank · JPY");
});

test("a cash account in VND takes whole units with its ₫ prefix (desktop)", async ({ page }) => {
  await openList(page);
  await openAddAccount(page);
  await field(page, "Account name").fill("Cash 137");
  await field(page, "Account type").selectOption("cash");
  await field(page, "Currency code").selectOption("VND");
  await expect(field(page, "Opening balance (VND)")).toBeVisible();
  await expect(drawer(page).locator(".account-amount-prefix")).toHaveText("₫");
  await expect(drawer(page).getByText("VND uses whole units, with no decimal places.")).toBeVisible();
  await field(page, "Opening balance (VND)").fill("150000");
  await Promise.all([
    page.waitForURL(/notice=created/),
    drawer(page).getByRole("button", { name: "Create account", exact: true }).click(),
  ]);
  await expect(listRegion(page).getByRole("link", { name: /^Cash 137\b/ })).toContainText("Cash · VND");
});

test("an investment ledger in USD takes two decimals with its $ prefix (desktop)", async ({ page }) => {
  await openList(page);
  await openAddAccount(page);
  await field(page, "Account name").fill("Brokerage 137");
  await field(page, "Account type").selectOption("investment");
  await field(page, "Currency code").selectOption("USD");
  await expect(drawer(page).locator(".account-amount-prefix")).toHaveText("$");
  await expect(drawer(page).getByText("USD allows up to 2 decimal places.")).toBeVisible();
  await field(page, "Opening balance (USD)").fill("1234.56");
  await Promise.all([
    page.waitForURL(/notice=created/),
    drawer(page).getByRole("button", { name: "Create account", exact: true }).click(),
  ]);
  await expect(listRegion(page).getByRole("link", { name: /^Brokerage 137\b/ })).toContainText("Investment ledger · USD");
});

test("a gold account is JPY only, asks for no opening balance and saves (desktop)", async ({ page }) => {
  await openList(page);
  await openAddAccount(page);
  await field(page, "Account name").fill("Gold 137");
  await field(page, "Account type").selectOption("gold");
  await expect(field(page, "Currency code")).toHaveCount(0);
  await expect(drawer(page).getByText("Gold accounts are JPY only.")).toBeVisible();
  await expect(drawer(page).getByLabel("Opening effective date")).toHaveCount(0);
  await expect(drawer(page).locator(".account-amount-field")).toHaveCount(0);
  await Promise.all([
    page.waitForURL(/notice=created/),
    drawer(page).getByRole("button", { name: "Create account", exact: true }).click(),
  ]);
  await expect(listRegion(page).getByRole("link", { name: /^Gold 137\b/ })).toContainText("Gold");
});

test("a refused save keeps every typed value and focuses the first invalid field (desktop)", async ({ page }) => {
  await openList(page);
  await openAddAccount(page);
  // A blank-looking name passes the browser's required check and is refused by the server after trimming.
  await field(page, "Account name").fill("   ");
  await field(page, "Account type").selectOption("cash");
  await field(page, "Currency code").selectOption("USD");
  await field(page, "Opening balance (USD)").fill("1.234");
  await drawer(page).getByLabel("Opening effective date").fill("2026-02-10");
  await drawer(page).getByRole("checkbox", { name: "Include in net worth", exact: true }).uncheck();
  await drawer(page).getByRole("button", { name: "Create account", exact: true }).click();
  await expect(drawer(page).getByRole("alert").filter({ hasText: "Review the highlighted account details." })).toBeVisible();
  await expect(drawer(page).getByText("Enter an account name.")).toBeVisible();
  await expect(drawer(page).getByText("USD allows at most 2 decimal places.")).toBeVisible();
  await expect(field(page, "Account name")).toHaveValue("   ");
  await expect(field(page, "Account type")).toHaveValue("cash");
  await expect(field(page, "Currency code")).toHaveValue("USD");
  await expect(field(page, "Opening balance (USD)")).toHaveValue("1.234");
  await expect(drawer(page).getByLabel("Opening effective date")).toHaveValue("2026-02-10");
  await expect(drawer(page).getByRole("checkbox", { name: "Include in net worth", exact: true })).not.toBeChecked();
  await expect(field(page, "Account name")).toBeFocused();
  await saveShot(page, "add-refused");
});

test("Escape with an unsaved draft asks first and keeps the drawer open when declined (desktop)", async ({ page }) => {
  await openList(page);
  await openAddAccount(page);
  await field(page, "Account name").fill("Draft 137");
  let asked = 0;
  page.once("dialog", (dialog) => {
    asked += 1;
    dialog.dismiss();
  });
  await page.keyboard.press("Escape");
  await expect.poll(() => asked).toBe(1);
  await expect(drawer(page)).toBeVisible();
  page.once("dialog", (dialog) => dialog.accept());
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/\/accounts$/);
  await expect(drawer(page)).toBeHidden();
});

// Developer words that must not reach the owner in the add or settings forms (#137 owner notes).
const DEVELOPER_WORDING = /schema|database|deployed|\brows?\b|payload|supabase|\bRPC\b|\bISO\b|migration/i;

test("the add form carries no developer wording and says the balance can be negative for each type (desktop)", async ({ page }) => {
  await openList(page);
  await openAddAccount(page);
  const text = await drawer(page).innerText();
  assert.doesNotMatch(text, DEVELOPER_WORDING);
  assert.match(text, /The balance can be negative, for example an overdraft\./);
  await field(page, "Account type").selectOption("cash");
  assert.match(await drawer(page).innerText(), /The balance can be negative, for example if more cash has gone out than you hold\./);
  await field(page, "Account type").selectOption("investment");
  assert.match(await drawer(page).innerText(), /The balance can be negative, for example when withdrawals are larger than the money put in\./);
  assert.doesNotMatch(await drawer(page).innerText(), /current account schema/);
});

test("the settings form carries no developer wording (desktop)", async ({ page }) => {
  await openSettings(page, state.everydayId);
  assert.doesNotMatch(await drawer(page).innerText(), DEVELOPER_WORDING);
});

test("a phone shows the add account sheet with its action row pinned and the list unchanged (390×844)", async ({ page }) => {
  await openList(page, PHONE);
  const before = await listGeometry(page);
  await openAddAccount(page);
  const after = await listGeometry(page);
  assert.deepEqual(after, before, "the list must not move or resize when the sheet opens");
  const sheet = await drawer(page).boundingBox();
  assert.ok(sheet, "the sheet has a box");
  assert.ok(Math.abs(sheet.y + sheet.height - PHONE.height) <= 1, "the sheet sits on the bottom edge");
  const row = await drawer(page).locator(".transaction-drawer-actions").boundingBox();
  assert.ok(row, "the action row has a box");
  assert.ok(Math.abs(row.y + row.height - (sheet.y + sheet.height)) <= 1, "the action row is pinned to the sheet bottom");
  const centre = await page.evaluate(({ x, y }) => {
    const hit = document.elementFromPoint(x, y);
    return Boolean(hit?.closest(".transaction-drawer-actions"));
  }, { x: row.x + row.width / 2, y: row.y + row.height / 2 });
  assert.ok(centre, "the action row is the element at its centre");
  await saveShot(page, "add-bank-empty", PHONE);
});

test("a phone keeps the last content above the pinned row when scrolled to the end (390×667)", async ({ page }) => {
  await openList(page, PHONE_SHORT);
  await openAddAccount(page);
  await drawer(page).getByLabel("Opening balance (JPY)").scrollIntoViewIfNeeded();
  await drawer(page).locator(".app-drawer-body").evaluate((body) => { body.scrollTop = body.scrollHeight; });
  const row = await drawer(page).locator(".transaction-drawer-actions").boundingBox();
  const lastContent = await drawer(page).locator(".transaction-drawer-note").last().boundingBox();
  assert.ok(row && lastContent);
  assert.ok(lastContent.y + lastContent.height <= row.y + 1, "content ends above the pinned row");
  const sheet = await drawer(page).boundingBox();
  assert.ok(sheet && Math.abs(row.y + row.height - (sheet.y + sheet.height)) <= 1, "the row is still pinned to the sheet bottom");
  await saveShot(page, "add-bank-scrolled", PHONE_SHORT);
});

test("a refused save on a phone keeps the values and focuses the first invalid field (390×844)", async ({ page }) => {
  await openList(page, PHONE);
  await openAddAccount(page);
  await field(page, "Account name").fill("   ");
  await field(page, "Account type").selectOption("cash");
  await field(page, "Currency code").selectOption("VND");
  await field(page, "Opening balance (VND)").fill("12.5");
  await drawer(page).getByRole("button", { name: "Create account", exact: true }).click();
  await expect(drawer(page).getByText("Enter an account name.")).toBeVisible();
  await expect(field(page, "Account name")).toBeFocused();
  await expect(field(page, "Opening balance (VND)")).toHaveValue("12.5");
  await expect(field(page, "Account type")).toHaveValue("cash");
  await expect(field(page, "Currency code")).toHaveValue("VND");
  await saveShot(page, "add-refused", PHONE);
});

function settingsForm(page) {
  return drawer(page).locator("form.account-settings-form");
}

async function openSettings(page, accountId) {
  await page.goto(`/accounts?selected=${accountId}&edit=1`);
  await expect(drawer(page)).toBeVisible();
  await expect(settingsForm(page).getByLabel("Account name", { exact: true })).toBeVisible();
}

test("Account settings opens with the rename form (Cancel and Save), Archive and Delete (desktop)", async ({ page }) => {
  await openSettings(page, state.savingsId);
  const form = settingsForm(page);
  await expect(form.getByLabel("Account name", { exact: true })).toHaveValue("Savings");
  await expect(form.getByRole("button", { name: "Cancel", exact: true })).toBeVisible();
  await expect(form.getByRole("button", { name: "Save account changes", exact: true })).toBeVisible();
  await expect(drawer(page).getByRole("button", { name: "Archive account", exact: true })).toBeVisible();
  await expect(drawer(page).getByLabel("Type “Savings” to confirm permanent deletion")).toBeVisible();
  await saveShot(page, "settings-open");
});

test("a refused rename keeps the typed name and focuses it; Cancel restores the saved name and asks nothing (desktop)", async ({ page }) => {
  await openSettings(page, state.savingsId);
  const form = settingsForm(page);
  const name = form.getByLabel("Account name", { exact: true });
  await name.fill("   ");
  await form.getByRole("button", { name: "Save account changes", exact: true }).click();
  await expect(drawer(page).getByText("Enter an account name.")).toBeVisible();
  await expect(name).toHaveValue("   ");
  await expect(name).toBeFocused();
  await name.fill("Renamed 137");
  await form.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(name).toHaveValue("Savings");
  let asked = 0;
  page.on("dialog", (dialog) => {
    asked += 1;
    void dialog.dismiss();
  });
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/\/accounts$/);
  expect(asked).toBe(0);
});

test("a rename saves and the list shows the new name (desktop)", async ({ page }) => {
  await openSettings(page, state.savingsId);
  await settingsForm(page).getByLabel("Account name", { exact: true }).fill("Savings 137");
  await Promise.all([
    page.waitForURL(/notice=saved/),
    settingsForm(page).getByRole("button", { name: "Save account changes", exact: true }).click(),
  ]);
  await expect(listRegion(page).getByRole("link", { name: /^Savings 137\b/ })).toBeVisible();
});

test("a refused delete keeps the typed confirmation; the right name deletes the unused account (desktop)", async ({ page }) => {
  await openSettings(page, state.walletId);
  const confirmation = drawer(page).getByLabel("Type “Wallet” to confirm permanent deletion");
  await confirmation.fill("Wrong");
  await drawer(page).getByRole("button", { name: "Delete account permanently", exact: true }).click();
  await expect(drawer(page).getByText("The account name did not match.", { exact: false })).toBeVisible();
  await expect(confirmation).toHaveValue("Wrong");
  await confirmation.fill("Wallet");
  await Promise.all([
    page.waitForURL(/notice=deleted/),
    drawer(page).getByRole("button", { name: "Delete account permanently", exact: true }).click(),
  ]);
  await expect(listRegion(page).getByRole("link", { name: /^Wallet\b/ })).toHaveCount(0);
});

test("archive needs its confirmation box, then the account is read-only (desktop)", async ({ page, request }) => {
  const archivable = await insertAccount(request, state.token, { name: "Archive me 137", account_kind: "bank", currency_code: "JPY", opening_balance: "500", opening_as_of: tokyoDate(-30) });
  await openSettings(page, archivable);
  await drawer(page).getByRole("button", { name: "Archive account", exact: true }).click();
  await expect(drawer(page).getByRole("checkbox", { name: /I understand Archive me 137/ })).not.toBeChecked();
  await drawer(page).getByRole("checkbox", { name: /I understand Archive me 137/ }).check();
  await Promise.all([
    page.waitForURL(/notice=archived/),
    drawer(page).getByRole("button", { name: "Archive account", exact: true }).click(),
  ]);
  await expect(page.getByRole("button", { name: /^Archived/ }).or(page.locator("#archived summary"))).toBeVisible();
});

// Design shots (#137): each state of the add form per account type, the refused save and the settings form, at both sizes.
// Nothing is saved here; the shots go to ~/.cache/faylo-redesign-notes/137-shots for the mockup comparison.
test("design shots: each add state and the settings form at 1440×900 and 390×844", async ({ page }) => {
  for (const viewport of [DESKTOP, PHONE]) {
    await openList(page, viewport);
    await openAddAccount(page);
    await field(page, "Account name").fill("Everyday");
    await field(page, "Opening balance (JPY)").fill("842310");
    await saveShot(page, "add-bank-filled", viewport);
    await field(page, "Account type").selectOption("cash");
    await field(page, "Currency code").selectOption("USD");
    await field(page, "Opening balance (USD)").fill("1234.56");
    await saveShot(page, "add-cash-usd", viewport);
    await field(page, "Account type").selectOption("investment");
    await saveShot(page, "add-investment-usd", viewport);
    await field(page, "Account type").selectOption("gold");
    await saveShot(page, "add-gold", viewport);
    await page.keyboard.press("Escape");
    await openSettings(page, state.savingsId);
    await saveShot(page, "settings-open", viewport);
    await page.keyboard.press("Escape");
  }
});

test("the draft guards and the console stay quiet across the add flow", async () => {
  assert.deepEqual(consoleProblems.filter((problem) => !/Download the React DevTools|favicon/.test(problem)), []);
});
