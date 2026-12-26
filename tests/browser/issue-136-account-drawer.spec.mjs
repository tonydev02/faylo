import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { AUTH_STATE_PATH } from "./constants.mjs";

// #136: the account drawer over the Accounts list (mockup artifacts/accounts/Accounts.html) at 1440×900 and 390×844.
// One serial flow over one synthetic fixture, seeded through the REST API and the owner RPCs (local Supabase only).
// Expected amounts are computed here from the fixture numbers, never copied from the screen.
const SUPABASE_URL = process.env.LOCAL_SUPABASE_URL ?? "";
const PUBLISHABLE_KEY = process.env.LOCAL_SUPABASE_PUBLISHABLE_KEY ?? "";
const OWNER_ID = process.env.FAYLO_BROWSER_TEST_OWNER_ID ?? "";
const SHOTS = path.join(os.homedir(), ".cache", "faylo-redesign-notes", "136-shots");
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };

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

function recordGold(request, token, accountId, entry) {
  return api(request, "POST", "/rest/v1/rpc/record_gold_entry", token, {
    p_account_id: accountId,
    p_kind: entry.kind,
    p_occurred_on: entry.occurredOn,
    p_grams: entry.grams === undefined ? null : String(entry.grams),
    p_price_per_gram: entry.pricePerGram === undefined ? null : String(entry.pricePerGram),
    p_total_paid: entry.totalPaid === undefined ? null : String(entry.totalPaid),
  });
}

function recordValuation(request, token, accountId, valuedOn, value) {
  return api(request, "POST", "/rest/v1/rpc/record_investment_valuation", token, { p_account_id: accountId, p_valued_on: valuedOn, p_value: String(value) });
}

function drawer(page) {
  return page.getByRole("dialog");
}

// The value block of the drawer (a labelled region), so a value that also appears in the history is not matched twice.
function valueBlock(panel) {
  return panel.getByRole("region", { name: "Current account value", exact: true });
}

function listRegion(page) {
  return page.getByRole("region", { name: "Accounts", exact: true });
}

function rowLink(page, name) {
  return listRegion(page).getByRole("link", { name: new RegExp(`^${name}\\b`) });
}

async function openList(page, viewport = DESKTOP) {
  await page.setViewportSize(viewport);
  await page.goto("/accounts");
  await page.waitForLoadState("networkidle");
  await expect(page.getByRole("heading", { name: "Accounts", exact: true, level: 1 })).toBeVisible();
}

async function saveShot(page, name, viewport = DESKTOP) {
  await mkdir(SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(SHOTS, `${name}-${viewport.width}x${viewport.height}.png`) });
}

test("the fixture: a bank account, a second bank account and an investment with a value", async ({ request }) => {
  const token = await authorised();
  const opened = tokyoDate(-60);
  state.bankId = await insertAccount(request, token, { name: "Everyday", account_kind: "bank", currency_code: "JPY", opening_balance: "842310", opening_as_of: opened });
  state.excludedId = await insertAccount(request, token, { name: "Joint account", account_kind: "bank", currency_code: "JPY", opening_balance: "350000", opening_as_of: opened, include_in_assets: false });
  state.sbiId = await insertAccount(request, token, { name: "SBI Securities", account_kind: "investment", currency_code: "JPY", opening_balance: "1000000", opening_as_of: opened });
  await recordValuation(request, token, state.sbiId, tokyoDate(-10), 1182400);
  state.staleId = await insertAccount(request, token, { name: "Brokerage 2", account_kind: "investment", currency_code: "JPY", opening_balance: "0", opening_as_of: tokyoDate(-90) });
  // Four valuations, all over 30 days old: the latest one still makes the value stale, and the history has more than three rows.
  await recordValuation(request, token, state.staleId, tokyoDate(-70), 480000);
  await recordValuation(request, token, state.staleId, tokyoDate(-60), 490000);
  await recordValuation(request, token, state.staleId, tokyoDate(-45), 500000);
  await recordValuation(request, token, state.staleId, tokyoDate(-40), 510000);
  state.emptyId = await insertAccount(request, token, { name: "Brokerage 3", account_kind: "investment", currency_code: "JPY", opening_balance: "0", opening_as_of: opened });
  state.archivedId = await insertAccount(request, token, { name: "Old cash", account_kind: "cash", currency_code: "JPY", opening_balance: "4200", opening_as_of: opened, status: "archived" });
  state.goldId = await insertAccount(request, token, { name: "Gold 24K", account_kind: "gold", currency_code: "JPY", opening_balance: "0", opening_as_of: opened });
  await recordGold(request, token, state.goldId, { kind: "starting", occurredOn: tokyoDate(-30), grams: 50, totalPaid: 550000 });
  await recordGold(request, token, state.goldId, { kind: "price", occurredOn: tokyoDate(-2), pricePerGram: 14850 });
  state.goldEmptyId = await insertAccount(request, token, { name: "Gold empty", account_kind: "gold", currency_code: "JPY", opening_balance: "0", opening_as_of: opened });
  state.scratchId = await insertAccount(request, token, { name: "Scratch", account_kind: "bank", currency_code: "JPY", opening_balance: "1000", opening_as_of: opened });
  state.token = token;
});

test("an old account link opens the drawer over the Accounts list (desktop)", async ({ page }) => {
  await page.goto(`/accounts/${state.bankId}`);
  await expect(page).toHaveURL(new RegExp(`/accounts\\?selected=${state.bankId}$`));
  await expect(drawer(page)).toBeVisible();
  await expect(drawer(page).getByRole("heading", { name: "Everyday", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Accounts", exact: true, level: 1 })).toBeVisible();
  await expect(rowLink(page, "Everyday")).toHaveAttribute("aria-current", "true");
  await expect(drawer(page).getByText("Bank · JPY · Included in net worth", { exact: true })).toBeVisible();
  assert.deepEqual(consoleProblems, []);
});

test("a deep link survives a refresh and the old account page keeps its URL params (#136)", async ({ page }) => {
  await page.goto(`/accounts?selected=${state.sbiId}`);
  await expect(drawer(page).getByRole("heading", { name: "SBI Securities", exact: true })).toBeVisible();
  await page.reload();
  await expect(drawer(page).getByRole("heading", { name: "SBI Securities", exact: true })).toBeVisible();
  await page.goto(`/accounts/${state.excludedId}?created=1`);
  await expect(page).toHaveURL(new RegExp(`/accounts\\?selected=${state.excludedId}&notice=created$`));
  await expect(drawer(page).getByRole("heading", { name: "Joint account", exact: true })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "Account created." })).toBeVisible();
});

test("opening a row overlays the drawer and the list does not move (desktop)", async ({ page }) => {
  await openList(page);
  const link = rowLink(page, "Everyday");
  await expect(link).toBeVisible();
  const before = await link.boundingBox();
  const networthBefore = await page.getByRole("region", { name: "Estimated net worth", exact: true }).boundingBox();
  await link.click();
  await expect(drawer(page)).toBeVisible();
  const after = await link.boundingBox();
  const networthAfter = await page.getByRole("region", { name: "Estimated net worth", exact: true }).boundingBox();
  assert.ok(before && after && networthBefore && networthAfter, "the list and the summary are measured");
  assert.equal(after.x, before.x, "the row does not move sideways when the drawer opens");
  assert.equal(after.y, before.y, "the row does not move down when the drawer opens");
  assert.equal(after.width, before.width, "the row keeps its width when the drawer opens");
  assert.equal(networthAfter.width, networthBefore.width, "the summary keeps its width when the drawer opens");
  await saveShot(page, "drawer-bank");
});

// Owner decision (#136 round 3): Accounts fills the width beside the sidebar like Transactions (AppShell wide). The drawer
// overlays the list, so the list box is the same with the drawer closed and open.
test("Accounts fills the width beside the sidebar like Transactions at 1920, and the list does not move with the drawer (1920)", async ({ page }) => {
  // The content edges: the title (h1), the first card and a list card, against the same elements on Transactions. The
  // top bar edges too. Measured at four widths; the h1 top offsets are written out for the review.
  const measure = async (path, parts) => {
    await page.goto(path);
    await expect(page.locator("header.app-header")).toHaveCount(1);
    await expect(page.locator(parts.h1).first()).toBeVisible();
    const boxes = {};
    for (const [key, selector] of Object.entries(parts.boxes)) {
      await expect(page.locator(selector).first()).toBeVisible();
      const box = await page.locator(selector).first().boundingBox();
      assert.ok(box, `${path}: ${selector} is measured`);
      boxes[key] = { left: box.x, right: box.x + box.width, top: box.y };
    }
    const bar = await page.locator("header.app-header > div").first().boundingBox();
    assert.ok(bar, `${path}: the top bar is measured`);
    boxes.topBar = { left: bar.x, right: bar.x + bar.width };
    return boxes;
  };
  const edgeReport = {};
  for (const viewport of [{ width: 1920, height: 1000 }, { width: 1440, height: 900 }, { width: 1024, height: 768 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(viewport);
    const transactions = await measure("/transactions", {
      h1: "h1.tx-title",
      boxes: { h1: "h1.tx-title", firstCard: ".tx-list-card", listCard: ".tx-list-card" },
    });
    const accounts = await measure("/accounts", {
      h1: ".account-workspace-list-header h1",
      boxes: { h1: ".account-workspace-list-header h1", firstCard: ".account-networth", listCard: ".account-workspace-group" },
    });
    edgeReport[viewport.width] = { transactions, accounts };
    const near = (a, b) => Math.abs(a - b) <= 1;
    const label = `${viewport.width}px`;
    assert.ok(near(accounts.h1.left, transactions.h1.left), `${label}: the Accounts title starts where the Transactions title does (${accounts.h1.left} vs ${transactions.h1.left})`);
    assert.ok(near(accounts.firstCard.left, transactions.firstCard.left) && near(accounts.firstCard.right, transactions.firstCard.right), `${label}: the first card's edges match Transactions (${JSON.stringify(accounts.firstCard)} vs ${JSON.stringify(transactions.firstCard)})`);
    assert.ok(near(accounts.listCard.left, transactions.listCard.left) && near(accounts.listCard.right, transactions.listCard.right), `${label}: the list card's edges match Transactions (${JSON.stringify(accounts.listCard)} vs ${JSON.stringify(transactions.listCard)})`);
    assert.ok(near(accounts.topBar.left, transactions.topBar.left) && near(accounts.topBar.right, transactions.topBar.right), `${label}: the top bar sits the same on Accounts and Transactions`);
  }
  await mkdir(path.join(os.homedir(), ".cache", "faylo-redesign-notes"), { recursive: true });
  await writeFile(path.join(os.homedir(), ".cache", "faylo-redesign-notes", "136-round4-edges.json"), JSON.stringify(edgeReport, null, 2));

  await page.setViewportSize({ width: 1920, height: 1000 });
  await page.goto("/accounts");
  await expect(page.locator("header.app-header")).toHaveCount(1);
  await expect(listRegion(page)).toBeVisible();
  const closed = await listRegion(page).boundingBox();
  assert.ok(closed, "the list is measured with the drawer closed");
  const shotDir = path.join(os.homedir(), ".cache", "faylo-redesign-notes", "136-shots");
  const shots = process.env.FAYLO_136_SHOTS === "1";
  if (shots) {
    await mkdir(shotDir, { recursive: true });
    await page.screenshot({ path: path.join(shotDir, "width-accounts-1920x1000.png") });
  }
  await rowLink(page, "Everyday").click();
  await expect(drawer(page)).toBeVisible();
  if (shots) await page.screenshot({ path: path.join(shotDir, "width-accounts-drawer-1920x1000.png") });
  const open = await listRegion(page).boundingBox();
  assert.ok(open, "the list is measured with the drawer open");
  assert.ok(Math.abs(open.x - closed.x) <= 0.5 && Math.abs(open.width - closed.width) <= 0.5 && Math.abs(open.height - closed.height) <= 0.5, `the list box is the same with the drawer open (${JSON.stringify(closed)} vs ${JSON.stringify(open)})`);
  if (shots) {
    await page.keyboard.press("Escape");
    await expect(drawer(page)).toBeHidden();
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.screenshot({ path: path.join(shotDir, "width-accounts-1440x900.png") });
    // A fresh load at the phone size, so the shot is the phone layout and not a resize of the desktop page.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/accounts");
    await expect(page.locator("header.app-header")).toHaveCount(1);
    await expect(listRegion(page)).toBeVisible();
    await page.screenshot({ path: path.join(shotDir, "width-accounts-390x844.png") });
  }
});

test("close, Escape and browser Back all return to the list, and focus goes back to the row (desktop)", async ({ page }) => {
  await openList(page);
  await rowLink(page, "Everyday").click();
  await expect(drawer(page)).toBeVisible();
  await drawer(page).getByRole("button", { name: "Close", exact: true }).click();
  await expect(page).toHaveURL(/\/accounts$/);
  await expect(drawer(page)).toBeHidden();
  await expect(rowLink(page, "Everyday")).toBeFocused();

  await rowLink(page, "SBI Securities").click();
  await expect(drawer(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/\/accounts$/);
  await expect(drawer(page)).toBeHidden();

  await rowLink(page, "Everyday").click();
  await expect(drawer(page)).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/\/accounts$/);
  await expect(drawer(page)).toBeHidden();
});

test("the include switch changes net worth membership and keeps the drawer open (desktop)", async ({ page }) => {
  await openList(page);
  await rowLink(page, "Everyday").click();
  const switchControl = drawer(page).getByRole("switch", { name: "Include in net worth", exact: true });
  await expect(switchControl).toHaveAttribute("aria-checked", "true");
  await switchControl.click();
  await expect(page).toHaveURL(new RegExp(`selected=${state.bankId}`));
  await expect(drawer(page).getByRole("switch", { name: "Include in net worth", exact: true })).toHaveAttribute("aria-checked", "false");
  await expect(drawer(page).getByText("Bank · JPY · Not in net worth", { exact: true })).toBeVisible();
  await drawer(page).getByRole("switch", { name: "Include in net worth", exact: true }).click();
  await expect(drawer(page).getByRole("switch", { name: "Include in net worth", exact: true })).toHaveAttribute("aria-checked", "true");
  await expect(drawer(page).getByText("Bank · JPY · Included in net worth", { exact: true })).toBeVisible();
});

test("on a phone the drawer is a bottom sheet that fits the viewport and clears the bottom", async ({ page }) => {
  await openList(page, PHONE);
  await rowLink(page, "SBI Securities").click();
  await expect(drawer(page)).toBeVisible();
  // The sheet slides in from below, so it is measured once the slide has finished, not while it moves.
  await expect.poll(async () => {
    const box = await drawer(page).boundingBox();
    return box ? { top: box.y >= 0, bottom: box.y + box.height <= PHONE.height + 0.5, left: box.x >= 0, right: box.x + box.width <= PHONE.width + 0.5 } : null;
  }, { timeout: 3000 }).toEqual({ top: true, bottom: true, left: true, right: true });
  await saveShot(page, "drawer-investment", PHONE);
  assert.deepEqual(consoleProblems, []);
});

// Slice 2 (#136): the value block of an investment and the Update value action.
test("the investment drawer shows its value, the date it is as of, and no stale note while current", async ({ page }) => {
  await page.goto(`/accounts?selected=${state.sbiId}`);
  const panel = drawer(page);
  await expect(panel.getByRole("heading", { name: "SBI Securities", exact: true })).toBeVisible();
  await expect(panel.getByText("Current value", { exact: true })).toBeVisible();
  await expect(panel.getByText(/Value as of /)).toBeVisible();
  await expect(valueBlock(panel).getByText("¥1,182,400", { exact: true })).toBeVisible();
  await expect(panel.getByText(/The latest value is more than 30 days old/)).toHaveCount(0);
  await expect(panel.getByText("Investment ledger · JPY · Included in net worth", { exact: true })).toBeVisible();
});

// Round 3: the value history amount is the mockup's 14px ink (not the shared 12px muted date rule), and an open disclosure
// title is ink at rest. Checked at both sizes; the mouse moves away first, because hover tints a title mint.
test("value history amounts are 14px ink and an open disclosure title is ink at rest, at 1440 and 390", async ({ page }) => {
  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    await page.setViewportSize(viewport);
    await page.goto(`/accounts?selected=${state.sbiId}`);
    const panel = drawer(page);
    await expect(panel.getByRole("heading", { name: "SBI Securities", exact: true })).toBeVisible();
    const valueToggle = panel.getByRole("button", { name: /^Value history/ });
    if ((await valueToggle.getAttribute("aria-expanded")) !== "true") await valueToggle.click();
    const amount = panel.getByRole("button", { name: /^Edit value of / }).first().locator("xpath=ancestor::li[1]").locator(".account-movement-value strong");
    await expect(amount).toBeVisible();
    const ink = await panel.locator(".account-drawer-balance > strong").first().evaluate((node) => getComputedStyle(node).color);
    const amountStyle = await amount.evaluate((node) => {
      const target = node.querySelector("span") ?? node;
      const style = getComputedStyle(target);
      return { size: style.fontSize, weight: Number(style.fontWeight), color: style.color };
    });
    assert.equal(amountStyle.size, "14px", `${viewport.width}px: the value amount is 14px`);
    assert.ok(amountStyle.weight >= 500, `${viewport.width}px: the value amount is at least weight 500`);
    assert.equal(amountStyle.color, ink, `${viewport.width}px: the value amount is ink`);

    const movements = panel.getByRole("button", { name: /^Actual movements/ });
    if ((await movements.getAttribute("aria-expanded")) !== "true") await movements.click();
    await page.mouse.move(0, 0);
    const titleColor = await movements.evaluate((node) => getComputedStyle(node).color);
    assert.equal(titleColor, ink, `${viewport.width}px: the Actual movements title is ink at rest`);
  }
});

// Round 2 (mockup): the bank balance is "Current balance" with a day-only date and no extra note.
test("the bank balance is labelled Current balance, dated by day only, with no extra note (desktop)", async ({ page }) => {
  await page.goto(`/accounts?selected=${state.bankId}`);
  const panel = drawer(page);
  const balance = panel.getByRole("region", { name: "Current account balance", exact: true });
  await expect(balance.getByText("Current balance", { exact: true })).toBeVisible();
  await expect(balance.getByText(/^As of [A-Z][a-z]{2} \d{1,2}, \d{4}$/)).toBeVisible();
  await expect(panel.getByText("Current native-currency balance", { exact: true })).toHaveCount(0);
  await expect(panel.getByText(/native currency only/)).toHaveCount(0);
  await expect(balance.getByText(/GMT|JST|\d{1,2}:\d{2}/)).toHaveCount(0);
});

// Round 2 (mockup .mov rows): Value as the title with the date under it, the amount in ink at 14px, bare 44px icon buttons.
test("a value history row has Value as its title, the date under it, the amount in ink, and 44px Edit and Delete icons (desktop)", async ({ page }) => {
  await page.goto(`/accounts?selected=${state.sbiId}`);
  const panel = drawer(page);
  const toggle = panel.getByRole("button", { name: /^Value history/ });
  if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
  const row = panel.getByRole("button", { name: /^Edit value of / }).first().locator("xpath=ancestor::li[1]");
  await expect(row.locator(".account-movement-main strong")).toHaveText("Value");
  await expect(row.locator(".account-movement-main span")).toHaveText(/^[A-Z][a-z]{2} \d{1,2}, \d{4}$/);
  await expect(row.locator(".account-movement-value strong")).toHaveCSS("font-size", "14px");
  const edit = row.getByRole("button", { name: /^Edit value of / });
  const deleteButton = row.getByRole("button", { name: /^Delete value of / });
  await expect(deleteButton).toBeVisible();
  const editBox = await edit.boundingBox();
  assert.ok(editBox, "Edit icon has a box");
  assert.equal(Math.round(editBox.width), 44, "Edit hit area is 44px wide");
  assert.equal(Math.round(editBox.height), 44, "Edit hit area is 44px tall");
  const deleteBox = await deleteButton.boundingBox();
  assert.ok(deleteBox && editBox.x < deleteBox.x, "Edit sits left of Delete");
});

// Round 2 (mockup settings state): Account type is a fact. #137 rewrote the rename form to the drawer's action row, so it now
// reads Cancel (44px, left) then the mint Save (44px); the old "Save alone, no Cancel" assertion no longer describes it.
test("Account settings lists the account type after the opening date, and its action row is Cancel then the mint Save (desktop)", async ({ page }) => {
  await page.goto(`/accounts?selected=${state.sbiId}&edit=1`);
  const panel = drawer(page);
  const facts = panel.locator(".account-drawer-facts");
  await expect(facts.locator("dt").nth(2)).toBeVisible();
  const labels = await facts.locator("dt").allTextContents();
  assert.deepEqual(labels.slice(0, 3), ["Opening balance", "Opening date", "Account type"]);
  await expect(facts.locator("dd").nth(2)).toHaveText("Investment ledger");
  const save = panel.getByRole("button", { name: "Save account changes", exact: true });
  await expect(save).toBeVisible();
  const saveBox = await save.boundingBox();
  assert.ok(saveBox, "Save has a box");
  assert.equal(Math.round(saveBox.height), 44, "Save is 44px tall");
  const cancel = panel.getByRole("button", { name: "Cancel", exact: true });
  await expect(cancel).toHaveCount(1);
  const cancelBox = await cancel.boundingBox();
  assert.ok(cancelBox && Math.round(cancelBox.height) === 44 && cancelBox.x < saveBox.x, "Cancel is 44px and left of Save");
});

test("a stale investment says its value is more than 30 days old", async ({ page }) => {
  await page.goto(`/accounts?selected=${state.staleId}`);
  await expect(drawer(page).getByText(/The latest value is more than 30 days old/)).toBeVisible();
});

test("an investment with no value shows No value yet and the first value form", async ({ page }) => {
  await page.goto(`/accounts?selected=${state.emptyId}`);
  const panel = drawer(page);
  await expect(panel.getByText("No value yet", { exact: true })).toBeVisible();
  await expect(panel.getByRole("button", { name: "Save first value", exact: true })).toBeVisible();
  await expect(panel.getByRole("button", { name: "Update value", exact: true })).toHaveCount(0);
});

test("Update value replaces its button with the value form, prefilled and stacked; Cancel is left of Save (desktop)", async ({ page }) => {
  await page.goto(`/accounts?selected=${state.sbiId}`);
  const panel = drawer(page);
  const update = panel.getByRole("button", { name: "Update value", exact: true });
  await expect(update).toBeVisible();
  await expect(panel.getByLabel(/Value in JPY/)).toHaveCount(0);
  await update.click();
  // The form replaces the button (mockup update-value state).
  await expect(update).toHaveCount(0);
  const valueField = panel.getByLabel(/Value in JPY/);
  await expect(valueField).toBeVisible();
  // Prefilled with the current value; saving strips the commas, so the stored value is the same number.
  await expect(valueField).toHaveValue("1,182,400");
  const dateBox = await panel.getByLabel("Date", { exact: true }).boundingBox();
  const valueBox = await valueField.boundingBox();
  assert.ok(dateBox && valueBox && dateBox.y + dateBox.height <= valueBox.y, "Date sits above Value in JPY");
  assert.ok(Math.abs(dateBox.width - valueBox.width) <= 40, "Date and value are full width, stacked");
  const cancelBox = await panel.getByRole("button", { name: "Cancel", exact: true }).boundingBox();
  const saveBox = await panel.getByRole("button", { name: "Save", exact: true }).boundingBox();
  assert.ok(cancelBox && saveBox && cancelBox.x + cancelBox.width <= saveBox.x, "Cancel is left of Save");
  assert.equal(Math.round(cancelBox.height), 44, "Cancel is 44px tall");
  assert.equal(Math.round(saveBox.height), 44, "Save is 44px tall");
  await panel.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(panel.getByLabel(/Value in JPY/)).toHaveCount(0);
  await expect(update).toBeVisible();

  await update.click();
  await panel.getByLabel(/Value in JPY/).fill("1200000");
  await panel.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`selected=${state.sbiId}&notice=value-saved`));
  await expect(valueBlock(drawer(page)).getByText("¥1,200,000", { exact: true })).toBeVisible();
  await expect(drawer(page).getByText("Value saved. The balance uses the latest value and later transfers.")).toBeVisible();
});

// Slice 3 (#136): Value history and Actual movements are collapsed by default; when open each shows the latest 3.
function disclosureToggle(panel, title) {
  return panel.getByRole("button", { name: new RegExp(`^${title}\\b`) });
}

test("Value history is collapsed by default, shows the latest 3 when open, and See all valuations shows the rest", async ({ page }) => {
  await page.goto(`/accounts?selected=${state.staleId}`);
  const panel = drawer(page);
  const toggle = disclosureToggle(panel, "Value history");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(panel.getByRole("button", { name: /^Edit value of / })).toHaveCount(0);
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(panel.getByRole("button", { name: /^Edit value of / })).toHaveCount(3);
  await panel.getByRole("button", { name: "See all valuations", exact: true }).click();
  await expect(panel.getByRole("button", { name: /^Edit value of / })).toHaveCount(4);
  await expect(panel.getByRole("button", { name: "See all valuations", exact: true })).toHaveCount(0);
});

test("Actual movements is collapsed by default and ends with See all in Transactions for the account", async ({ page }) => {
  await page.goto(`/accounts?selected=${state.bankId}`);
  const panel = drawer(page);
  const toggle = disclosureToggle(panel, "Actual movements");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(panel.getByRole("link", { name: "See all in Transactions", exact: true })).toHaveCount(0);
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(panel.getByText("No recorded movements", { exact: true }).first()).toBeVisible();
  await expect(panel.getByRole("link", { name: "See all in Transactions", exact: true })).toHaveAttribute("href", `/transactions?account=${state.bankId}`);
  await expect(panel.getByRole("link", { name: "All transactions", exact: true })).toHaveCount(0);
});

// Slice 4 (#136): the actions are a vertical list, one per row; an archived account has none.
test("the account actions are a vertical list: Transfer, then Adjust balance (desktop)", async ({ page }) => {
  await page.goto(`/accounts?selected=${state.bankId}`);
  const actions = drawer(page).getByRole("region", { name: "Account actions", exact: true });
  const items = actions.getByRole("listitem");
  await expect(items).toHaveCount(2);
  await expect(items.nth(0).getByRole("link", { name: "Transfer", exact: true })).toHaveAttribute("href", "/transactions?create=transfer");
  await expect(items.nth(1).getByRole("link", { name: "Adjust balance", exact: true })).toHaveAttribute("href", "/transactions?create=adjustment");
  await expect(drawer(page).getByRole("link", { name: "All transactions", exact: true })).toHaveCount(0);
});

test("an archived account has no actions, no net worth switch and says it is read-only", async ({ page }) => {
  await page.goto(`/accounts?selected=${state.archivedId}`);
  const panel = drawer(page);
  await expect(panel.getByText("Cash · JPY · Archived", { exact: true })).toBeVisible();
  await expect(panel.getByRole("region", { name: "Account actions", exact: true })).toHaveCount(0);
  await expect(panel.getByRole("link", { name: "Transfer", exact: true })).toHaveCount(0);
  await expect(panel.getByRole("switch", { name: "Include in net worth", exact: true })).toHaveCount(0);
  await expect(panel.getByText("This account is archived and cannot receive new activity.", { exact: true })).toBeVisible();
});

// Slice 5 (#136): Account settings is collapsed by default and holds rename, archive and delete (typed name, also archived).
function settingsToggle(panel) {
  return panel.getByRole("button", { name: /^Account settings\b/ });
}

test("Account settings is collapsed by default and opens the rename, archive and delete forms", async ({ page }) => {
  await page.goto(`/accounts?selected=${state.bankId}`);
  const panel = drawer(page);
  const toggle = settingsToggle(panel);
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(panel.getByLabel("Account name", { exact: true })).toBeHidden();
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(panel.getByLabel("Account name", { exact: true })).toHaveValue("Everyday");
  await expect(panel.getByRole("button", { name: "Save account changes", exact: true })).toBeVisible();
  await expect(panel.getByRole("heading", { name: "Archive account", exact: true })).toBeVisible();
  await expect(panel.getByRole("heading", { name: "Delete unused account", exact: true })).toBeVisible();
});

test("?edit=1 opens Account settings already expanded", async ({ page }) => {
  await page.goto(`/accounts?selected=${state.bankId}&edit=1`);
  await expect(settingsToggle(drawer(page))).toHaveAttribute("aria-expanded", "true");
});

// Wrap-up S10: a link out of the drawer asks before it drops an unsaved account draft, as the other drawer links do.
test("a link out of an edited account draft asks before it leaves (desktop)", async ({ page }) => {
  await page.goto(`/accounts?selected=${state.bankId}&edit=1`);
  const panel = drawer(page);
  await panel.getByLabel("Account name", { exact: true }).fill("Draft name not saved");
  const asked = page.waitForEvent("dialog", { timeout: 10_000 });
  // The click is not awaited before the dialog: a native confirm holds the click open until it is answered.
  const clicked = panel.getByRole("region", { name: "Account actions", exact: true }).getByRole("link", { name: "Transfer", exact: true }).click();
  const confirmation = await asked;
  expect(confirmation.message()).toMatch(/unsaved changes/);
  await confirmation.dismiss();
  await clicked;
  await expect(page).toHaveURL(new RegExp(`selected=${state.bankId}`));
  await expect(panel.getByLabel("Account name", { exact: true })).toHaveValue("Draft name not saved");
});

test("renaming keeps the net worth state of an excluded account", async ({ page }) => {
  await page.goto(`/accounts?selected=${state.excludedId}`);
  const panel = drawer(page);
  await settingsToggle(panel).click();
  await panel.getByLabel("Account name", { exact: true }).fill("Joint account renamed");
  await panel.getByRole("button", { name: "Save account changes", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`selected=${state.excludedId}&notice=saved`));
  await expect(drawer(page).getByRole("heading", { name: "Joint account renamed", exact: true })).toBeVisible();
  await expect(drawer(page).getByText("Bank · JPY · Not in net worth", { exact: true })).toBeVisible();
  await expect(drawer(page).getByRole("switch", { name: "Include in net worth", exact: true })).toHaveAttribute("aria-checked", "false");
});

test("archiving needs its confirmation box, then the account is read-only and keeps Delete", async ({ page }) => {
  await page.goto(`/accounts?selected=${state.emptyId}`);
  const panel = drawer(page);
  await settingsToggle(panel).click();
  const confirm = panel.getByRole("checkbox", { name: /I understand Brokerage 3 will become read-only/ });
  await expect(confirm).toHaveAttribute("required", "");
  await confirm.check();
  await panel.getByRole("button", { name: "Archive account", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`selected=${state.emptyId}&notice=archived`));
  await expect(drawer(page).getByText("Investment ledger · JPY · Archived", { exact: true })).toBeVisible();
  await expect(drawer(page).getByRole("switch", { name: "Include in net worth", exact: true })).toHaveCount(0);
  // Settings stays open after the save (the owner is still working there), and Delete is still offered.
  await expect(settingsToggle(drawer(page))).toHaveAttribute("aria-expanded", "true");
  await expect(drawer(page).getByRole("heading", { name: "Delete unused account", exact: true })).toBeVisible();
});

test("delete needs the typed account name, for an active and an archived account", async ({ page, request }) => {
  await page.goto(`/accounts?selected=${state.scratchId}`);
  const panel = drawer(page);
  await settingsToggle(panel).click();
  const confirmation = panel.getByLabel(/Type “Scratch” to confirm permanent deletion/);
  await confirmation.fill("scratch");
  await panel.getByRole("button", { name: "Delete account permanently", exact: true }).click();
  await expect(panel.getByRole("alert").filter({ hasText: "The account name did not match" })).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`selected=${state.scratchId}$`));
  await confirmation.fill("Scratch");
  await panel.getByRole("button", { name: "Delete account permanently", exact: true }).click();
  await expect(page).toHaveURL(/\/accounts\?notice=deleted$/);
  await expect(drawer(page)).toBeHidden();
  await expect(rowLink(page, "Scratch")).toHaveCount(0);

  // A spare archived account is deleted here, so the design shots keep the Old cash fixture for their archived state.
  const spareId = await insertAccount(request, state.token, { name: "Spare cash", account_kind: "cash", currency_code: "JPY", opening_balance: "0", opening_as_of: tokyoDate(-60), status: "archived" });
  await page.goto(`/accounts?selected=${spareId}`);
  const archivedPanel = drawer(page);
  await settingsToggle(archivedPanel).click();
  await archivedPanel.getByLabel(/Type “Spare cash” to confirm permanent deletion/).fill("Spare cash");
  await archivedPanel.getByRole("button", { name: "Delete account permanently", exact: true }).click();
  await expect(page).toHaveURL(/\/accounts\?notice=deleted$/);
  await expect(rowLink(page, "Spare cash")).toHaveCount(0);
});

// Slice 6 (#136): gold keeps every function in the drawer, in the same pattern as investments.
test("a gold account with no starting holding shows the starting holding form and no value (desktop)", async ({ page }) => {
  await page.goto(`/accounts?selected=${state.goldEmptyId}`);
  const panel = drawer(page);
  await expect(panel.getByText("Gold · JPY · Included in net worth", { exact: true })).toBeVisible();
  await expect(panel.getByRole("heading", { name: "Starting holding", exact: true })).toBeVisible();
  await expect(panel.getByRole("button", { name: "Save starting holding", exact: true })).toBeVisible();
  await expect(panel.getByRole("region", { name: "Current gold value", exact: true })).toHaveCount(0);
});

test("the gold value block shows grams, the latest price, the value and the cost (desktop)", async ({ page }) => {
  await page.goto(`/accounts?selected=${state.goldId}`);
  const value = drawer(page).getByRole("region", { name: "Current gold value", exact: true });
  await expect(value.getByText("50 g", { exact: true })).toBeVisible();
  await expect(value.getByText("¥742,500", { exact: true })).toBeVisible();
  await expect(value.getByText("¥14,850", { exact: true })).toBeVisible();
  await expect(value.getByText("¥550,000", { exact: true })).toBeVisible();
  await expect(value.getByText(/Transfers into or out of this account move money but do not change its value/)).toBeVisible();
});

test("gold Entries is collapsed by default, shows the latest 3, and See all entries shows the rest", async ({ request, page }) => {
  // Two more price updates so the gold account has four entries: the starting holding and three prices.
  const token = await authorised();
  await recordGold(request, token, state.goldId, { kind: "price", occurredOn: tokyoDate(-5), pricePerGram: 14000 });
  await recordGold(request, token, state.goldId, { kind: "price", occurredOn: tokyoDate(-8), pricePerGram: 13500 });
  await page.goto(`/accounts?selected=${state.goldId}`);
  const panel = drawer(page);
  const toggle = disclosureToggle(panel, "Entries");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await toggle.click();
  await expect(panel.getByRole("button", { name: /^Edit (price update|starting holding) of / })).toHaveCount(3);
  await panel.getByRole("button", { name: "See all entries", exact: true }).click();
  // The starting holding and three price updates: four entries in all.
  await expect(panel.getByRole("button", { name: /^Edit (price update|starting holding) of / })).toHaveCount(4);
});

test("Add entry records a price update and the value follows it (desktop)", async ({ page }) => {
  await page.goto(`/accounts?selected=${state.goldId}`);
  const panel = drawer(page);
  await panel.getByRole("button", { name: "Price update", exact: true }).click();
  await panel.getByLabel("Date", { exact: true }).fill(tokyoDate(0));
  await panel.getByLabel("Price per gram (¥)").fill("15000");
  await panel.getByRole("button", { name: "Save entry", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`selected=${state.goldId}&notice=gold-saved`));
  const value = drawer(page).getByRole("region", { name: "Current gold value", exact: true });
  await expect(value.getByText("¥750,000", { exact: true })).toBeVisible();
  await expect(value.getByText("¥15,000", { exact: true })).toBeVisible();
});

test("the gold settings and actions are the same as an investment's (desktop)", async ({ page }) => {
  await page.goto(`/accounts?selected=${state.goldId}`);
  const panel = drawer(page);
  await expect(panel.getByRole("switch", { name: "Include in net worth", exact: true })).toHaveAttribute("aria-checked", "true");
  const items = panel.getByRole("region", { name: "Account actions", exact: true }).getByRole("listitem");
  await expect(items).toHaveCount(2);
  await settingsToggle(panel).click();
  await expect(panel.getByLabel("Account name", { exact: true })).toHaveValue("Gold 24K");
});

// Design shots (#136): every drawer state the mockup shows, at both sizes, for the design pass. Runs only on request
// (FAYLO_136_SHOTS=1), so the normal browser run does not write screenshots.
test("design shots: each drawer state at 1440×900 and 390×844", async ({ page, request }) => {
  test.skip(process.env.FAYLO_136_SHOTS !== "1", "design shots run only with FAYLO_136_SHOTS=1");
  const usdId = await insertAccount(request, state.token, { name: "Travel cash", account_kind: "cash", currency_code: "USD", opening_balance: "225", opening_as_of: tokyoDate(-60) });
  const states = [
    ["drawer-bank", `/accounts?selected=${state.bankId}`, async () => {}],
    ["drawer-bank-expanded", `/accounts?selected=${state.bankId}`, async (panel) => { await disclosureToggle(panel, "Actual movements").click(); }],
    ["settings", `/accounts?selected=${state.bankId}&edit=1`, async () => {}],
    ["drawer-foreign", `/accounts?selected=${usdId}`, async () => {}],
    ["drawer-investment", `/accounts?selected=${state.sbiId}`, async () => {}],
    ["drawer-investment-expanded", `/accounts?selected=${state.sbiId}`, async (panel) => {
      await disclosureToggle(panel, "Value history").click();
      await disclosureToggle(panel, "Actual movements").click();
    }],
    ["update-value", `/accounts?selected=${state.sbiId}`, async (panel) => { await panel.getByRole("button", { name: "Update value", exact: true }).click(); }],
    ["drawer-no-value", `/accounts?selected=${state.emptyId}`, async () => {}],
    ["drawer-archived", `/accounts?selected=${state.archivedId}`, async () => {}],
    ["drawer-stale", `/accounts?selected=${state.staleId}`, async () => {}],
    ["drawer-gold", `/accounts?selected=${state.goldId}`, async () => {}],
  ];
  for (const viewport of [DESKTOP, PHONE]) {
    await page.setViewportSize(viewport);
    for (const [name, url, prepare] of states) {
      await page.goto(url);
      const panel = drawer(page);
      await expect(panel).toBeVisible();
      await prepare(panel);
      await page.waitForTimeout(300);
      await saveShot(page, name, viewport);
    }
  }
});
