import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { AUTH_STATE_PATH } from "./constants.mjs";
import { waitForHydration } from "./hydration.mjs";
import { showArchivedMethods } from "./payment-method-drawer.mjs";

// #290: archived payment methods sit behind a line under the active list. Shown, they form their own group for the rest
// of the visit. Synthetic rows in this run's own owner's data (local Supabase only). Pictures go to FAYLO_290_SHOTS_DIR.
const SUPABASE_URL = process.env.LOCAL_SUPABASE_URL ?? "";
const PUBLISHABLE_KEY = process.env.LOCAL_SUPABASE_PUBLISHABLE_KEY ?? "";
const OWNER_ID = process.env.FAYLO_BROWSER_TEST_OWNER_ID ?? "";
const SHOT_DIR = process.env.FAYLO_290_SHOTS_DIR ?? "";
const VIEWPORTS = [{ width: 1440, height: 900 }, { width: 390, height: 844 }, { width: 320, height: 700 }];
const PICTURE_STYLE = ".mobile-nav-shell,.app-header{display:none!important}.settings-section-nav{position:static!important}";
const ARCHIVED_NOTE = "This payment method is archived. It cannot be used for new transactions. Past transactions are unchanged.";
const METHOD_KINDS = {
  "Main card": { kind: "debit_card", account: "everyday" },
  "Pocket cash": { kind: "cash", account: "cash" },
  "Travel card": { kind: "credit_card", account: null },
  "Old debit card": { kind: "debit_card", account: "everyday" },
  "Old wallet pay": { kind: "other", account: "everyday" },
};
const ACTIVE_THREE = ["Main card", "Pocket cash", "Travel card"];
const ARCHIVED_TWO = ["Old debit card", "Old wallet pay"];
const state = {};

test.describe.configure({ mode: "serial" });

async function api(request, method, pathName, data) {
  const response = await request.fetch(`${SUPABASE_URL}${pathName}`, {
    method,
    headers: { apikey: PUBLISHABLE_KEY, Authorization: `Bearer ${state.token}`, "Content-Type": "application/json", Prefer: "return=representation" },
    data,
  });
  const text = await response.text();
  if (!response.ok()) throw new Error(`${pathName} failed (${response.status()}): ${text}`);
  return text.length > 0 ? JSON.parse(text) : null;
}

const archive = (request, id) => api(request, "PATCH", `/rest/v1/payment_methods?id=eq.${id}`, { archived_at: new Date().toISOString() });

// The owner's leftover methods go first (the insert grant does not cover archived_at, so archived ones are patched after
// the insert). Returns the ids by name.
async function world(request, { active, archived }) {
  await api(request, "DELETE", `/rest/v1/payment_methods?user_id=eq.${OWNER_ID}`);
  const ids = {};
  for (const name of [...active, ...archived]) {
    const spec = METHOD_KINDS[name];
    const [method] = await api(request, "POST", "/rest/v1/payment_methods", [{
      user_id: OWNER_ID,
      name,
      method_kind: spec.kind,
      linked_account_id: spec.account ? state.accounts[spec.account].id : null,
    }]);
    ids[name] = method.id;
  }
  for (const name of archived) await archive(request, ids[name]);
  return ids;
}

const post = (request, methodId) => api(request, "POST", "/rest/v1/rpc/post_transaction", {
  p_idempotency_key: randomUUID(), p_transaction_kind: "expense", p_occurred_on: "2026-10-05", p_amount: "500", p_currency_code: "JPY",
  p_category_id: state.category.id, p_payment_method_id: methodId, p_entries: [{ account_id: state.accounts.everyday.id, amount: "-500", currency_code: "JPY" }],
  p_source: "manual", p_merchant: "Coffee", p_note: "Synthetic Issue 290 browser fixture; not real financial data.", p_adjustment_reason: null, p_occurred_at: null,
});

const section = (page) => page.locator("#transactions");
const activeRows = (page) => section(page).locator("ul.settings-method-list:not([aria-label]) .settings-method-row");
const archivedList = (page) => page.getByRole("list", { name: "Archived payment methods", exact: true });
const archivedRows = (page) => archivedList(page).locator(".settings-method-row");
const line = (page) => section(page).locator(".settings-archived-line");
const showButton = (page) => section(page).getByRole("button", { name: /^Show archived payment methods?$/ });
const hideButton = (page) => section(page).getByRole("button", { name: /^Hide archived payment methods?$/ });
const methodRow = (page, name) => section(page).locator(".settings-method-row").filter({ has: page.getByText(name, { exact: true }) });
const drawerOf = (page, name) => page.getByRole("dialog", { name, exact: true });
const deleteToggle = (scope) => scope.getByRole("button", { name: "Delete this payment method", exact: true });
const deleteButton = (scope) => scope.getByRole("button", { name: "Delete payment method", exact: true });
const archiveToggle = (scope) => scope.getByRole("button", { name: "Archive this payment method", exact: true });
const archiveCheck = (scope) => scope.getByRole("checkbox", { name: "Stop offering this method for new transactions", exact: true });
const archiveSubmit = (scope) => scope.getByRole("button", { name: "Archive payment method", exact: true });
const addButton = (page) => section(page).locator(".settings-method-toolbar").getByRole("button", { name: "Add payment method", exact: true });
const notice = (page, text) => page.getByRole("status").filter({ hasText: text });
const lineHidden = /^2 archived payment methods hidden/;

async function settled(page) {
  await page.evaluate(() => Promise.all([document.fonts.ready, ...document.getAnimations().map((animation) => animation.finished.catch(() => {}))]));
}

async function expectFits(page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

async function openMethod(page, name) {
  await waitForHydration(methodRow(page, name));
  await methodRow(page, name).click();
  const drawer = drawerOf(page, name);
  await expect(drawer).toBeVisible();
  return drawer;
}

// Plain viewport picture, for drawer and dialog states.
async function plainShot(page, name) {
  if (!SHOT_DIR) return;
  await mkdir(SHOT_DIR, { recursive: true });
  await settled(page);
  await page.screenshot({ path: path.join(SHOT_DIR, `${name}-${page.viewportSize().width}.png`) });
}

// The section as the mockup shows it: a viewport picture with the section at 124px, then the section alone with the app
// chrome hidden (the same steps as the mockup's capture script).
async function shots(page, name) {
  if (!SHOT_DIR) return;
  const width = page.viewportSize().width;
  await mkdir(SHOT_DIR, { recursive: true });
  await settled(page);
  await page.evaluate(() => {
    const top = document.querySelector("#transactions").getBoundingClientRect().top + window.scrollY;
    window.scrollTo({ top: top - 124, behavior: "instant" });
  });
  await settled(page);
  await page.screenshot({ path: path.join(SHOT_DIR, `${name}-screen-${width}.png`) });
  const style = await page.addStyleTag({ content: PICTURE_STYLE });
  await settled(page);
  const box = await section(page).boundingBox();
  const scrollTop = await page.evaluate(() => window.scrollY);
  const pad = width === 1440 ? 24 : 16;
  await page.screenshot({
    path: path.join(SHOT_DIR, `${name}-${width}.png`),
    fullPage: true,
    clip: { x: Math.max(0, box.x - pad), y: Math.max(0, box.y + scrollTop - pad), width: box.width + pad * 2, height: box.height + pad * 2 },
  });
  await style.evaluate((node) => node.remove());
}

async function openSettingsFromAccounts(page) {
  await page.goto("/accounts");
  const menu = page.getByRole("button", { name: "Account menu", disabled: false });
  await waitForHydration(menu);
  await menu.click();
  await page.getByRole("link", { name: "Settings", exact: true }).click();
  await expect(page.locator(".settings-dialog[open]")).toBeVisible();
}

test.beforeAll(async ({ request }) => {
  assert.ok(["127.0.0.1", "localhost"].includes(new URL(SUPABASE_URL).hostname), "browser fixtures must use local Supabase only");
  const authState = JSON.parse(await readFile(path.resolve(process.cwd(), AUTH_STATE_PATH), "utf8"));
  const cookie = authState.cookies.find((item) => item.value.startsWith("base64-"));
  assert.ok(cookie, "the local synthetic owner session must exist");
  const session = JSON.parse(Buffer.from(cookie.value.slice("base64-".length), "base64url").toString("utf8"));
  assert.equal(session.user.id, OWNER_ID);
  state.token = session.access_token;
  const suffix = randomUUID().slice(0, 6);
  const [everyday] = await api(request, "POST", "/rest/v1/accounts", [{ user_id: OWNER_ID, name: "Everyday account", account_kind: "bank", currency_code: "JPY", opening_balance: "100000", opening_as_of: "2026-09-01" }]);
  const [cash] = await api(request, "POST", "/rest/v1/accounts", [{ user_id: OWNER_ID, name: "Cash at home", account_kind: "cash", currency_code: "JPY", opening_balance: "50000", opening_as_of: "2026-09-01" }]);
  state.accounts = { everyday, cash };
  [state.category] = await api(request, "POST", "/rest/v1/categories", [{ user_id: OWNER_ID, kind: "expense", name: `Food ${suffix}` }]);
});

// Removes what can be removed. A method with a transaction is refused by the database and stays.
test.afterAll(async ({ request }) => {
  const methods = await api(request, "GET", `/rest/v1/payment_methods?select=id&user_id=eq.${OWNER_ID}`);
  for (const method of methods) {
    await request.fetch(`${SUPABASE_URL}/rest/v1/payment_methods?id=eq.${method.id}`, {
      method: "DELETE",
      headers: { apikey: PUBLISHABLE_KEY, Authorization: `Bearer ${state.token}` },
    });
  }
});

for (const viewport of VIEWPORTS) {
  test.describe(`at ${viewport.width}`, () => {
    test.use({ viewport });

    test("1 none archived: three active rows and no archived line", async ({ page, request }) => {
      await world(request, { active: ACTIVE_THREE, archived: [] });
      await page.goto("/settings");
      await expect(activeRows(page)).toHaveCount(3);
      await expect(section(page).locator(".settings-archived")).toHaveCount(0);
      await expectFits(page);
      await shots(page, "none");
    });

    test("2 two archived, hidden by default: the line, its button and its description", async ({ page, request }) => {
      await world(request, { active: ACTIVE_THREE, archived: ARCHIVED_TWO });
      await page.goto("/settings");
      await expect(activeRows(page)).toHaveCount(3);
      await expect(archivedList(page)).toHaveCount(0);
      await expect(line(page)).toHaveText(lineHidden);
      const show = section(page).getByRole("button", { name: "Show archived payment methods", exact: true });
      await expect(show).toHaveAccessibleDescription("2 archived payment methods hidden");
      await settled(page);
      const box = await show.boundingBox();
      assert.ok(box && box.width >= 44 && box.height >= 44, `the Show button is at least 44px, got ${JSON.stringify(box)}`);
      const lineBox = await line(page).boundingBox();
      assert.ok(lineBox && lineBox.height <= 50, `the line is one line, got ${JSON.stringify(lineBox)}`);
      await expectFits(page);
      await shots(page, "hidden");
    });

    test("3 one archived: the singular wording", async ({ page, request }) => {
      await world(request, { active: ACTIVE_THREE, archived: ["Old debit card"] });
      await page.goto("/settings");
      await expect(line(page)).toHaveText(/^1 archived payment method hidden/);
      await expect(section(page).getByRole("button", { name: "Show archived payment method", exact: true })).toBeVisible();
      await expectFits(page);
      await shots(page, "one");
    });

    test("4 show and hide by keyboard, with a visible focus ring and the group below the line", async ({ page, request }) => {
      await world(request, { active: ACTIVE_THREE, archived: ARCHIVED_TWO });
      await page.goto("/settings");
      await waitForHydration(showButton(page));
      await activeRows(page).last().focus();
      await page.keyboard.press("Tab");
      const show = showButton(page);
      await expect(show).toBeFocused();
      const outline = await show.evaluate((element) => {
        const style = getComputedStyle(element);
        return { style: style.outlineStyle, width: parseFloat(style.outlineWidth) };
      });
      expect(outline.style).not.toBe("none");
      expect(outline.width).toBeGreaterThanOrEqual(2);
      await shots(page, "focus");
      await expect(show).toBeFocused();

      await page.keyboard.press("Enter");
      await expect(archivedList(page)).toBeVisible();
      const hide = hideButton(page);
      await expect(hide).toBeFocused();
      await expect(hide).toHaveAccessibleDescription("2 archived payment methods");
      await expect(archivedRows(page)).toHaveCount(2);
      await expect(archivedRows(page).locator(".settings-chip")).toHaveText(["Archived", "Archived"]);
      await expect(activeRows(page)).toHaveCount(3);
      // One evaluate reads both rects in one frame: focus starts a smooth scroll (html scroll-behavior), so two calls can measure at different positions.
      const gap = await section(page).locator(".settings-archived").evaluate((group) => group.querySelector("ul").getBoundingClientRect().top - group.querySelector(".settings-archived-line").getBoundingClientRect().bottom);
      expect(gap).toBeGreaterThanOrEqual(0);
      await expectFits(page);
      await shots(page, "shown");

      await page.keyboard.press("Tab");
      await expect(archivedRows(page).first()).toBeFocused();
      await shots(page, "focus-row");

      await page.keyboard.press("Shift+Tab");
      await expect(hideButton(page)).toBeFocused();
      await page.keyboard.press(" ");
      await expect(archivedList(page)).toHaveCount(0);
      await expect(showButton(page)).toBeFocused();
    });

    test("5 only archived: the empty box says no active methods, and the line sits under it", async ({ page, request }) => {
      await world(request, { active: [], archived: ARCHIVED_TWO });
      await page.goto("/settings");
      await expect(section(page).getByRole("heading", { name: "No active payment methods", exact: true })).toBeVisible();
      await expect(section(page).getByText("No payment methods yet", { exact: true })).toHaveCount(0);
      await expect(line(page)).toHaveText(lineHidden);
      await expectFits(page);
      await shots(page, "only");
      await showArchivedMethods(page);
      await expect(archivedRows(page)).toHaveCount(2);
      await expectFits(page);
      await shots(page, "only-shown");
    });

    test("6 no methods at all: the first-use box and no archived line", async ({ page, request }) => {
      await world(request, { active: [], archived: [] });
      await page.goto("/settings");
      await expect(section(page).getByRole("heading", { name: "No payment methods yet", exact: true })).toBeVisible();
      await expect(section(page).locator(".settings-archived")).toHaveCount(0);
      await expectFits(page);
    });

    test("7 archive with the group hidden: the notice, focus on Add, and the count goes up", async ({ page, request }) => {
      await world(request, { active: ACTIVE_THREE, archived: ARCHIVED_TWO });
      await page.goto("/settings");
      const drawer = await openMethod(page, "Travel card");
      await archiveToggle(drawer).click();
      await archiveCheck(drawer).check();
      await plainShot(page, "archiving");
      await archiveSubmit(drawer).click();

      await expect(page).toHaveURL(/methodArchived=1.*#transactions$/);
      await plainShot(page, "just-archived-landing");
      const status = notice(page, "Payment method archived.");
      await expect(status).toHaveText("Payment method archived. It is now with the archived ones, below the list. Existing transaction history is unchanged.");
      await expect(status).toBeInViewport();
      await expect(page.locator("dialog[open]")).toHaveCount(0);
      await expect(addButton(page)).toBeFocused();
      await expect(activeRows(page)).toHaveCount(2);
      await expect(activeRows(page).filter({ hasText: "Travel card" })).toHaveCount(0);
      await expect(line(page)).toHaveText(/^3 archived payment methods hidden/);
      await expectFits(page);
      await shots(page, "just-archived");

      await showArchivedMethods(page);
      await expect(archivedRows(page)).toHaveCount(3);
      await expect(archivedList(page).getByText("Travel card", { exact: true })).toBeVisible();
      await expectFits(page);
      await shots(page, "just-archived-open");
    });

    test("8 the group stays open through redirected saves and closes at a new visit", async ({ page, request }) => {
      await world(request, { active: ACTIVE_THREE, archived: ARCHIVED_TWO });
      await page.goto("/settings");
      await showArchivedMethods(page);

      const rename = await openMethod(page, "Main card");
      await rename.getByLabel("Method name").fill("Main card two");
      await rename.getByRole("button", { name: "Rename", exact: true }).click();
      await expect(page).toHaveURL(/methodSaved=1/);
      await expect(page.locator("dialog[open]")).toHaveCount(0);
      await expect(archivedList(page)).toBeVisible();
      await expect(methodRow(page, "Main card two")).toBeVisible();

      const travel = await openMethod(page, "Travel card");
      await archiveToggle(travel).click();
      await archiveCheck(travel).check();
      await archiveSubmit(travel).click();
      await expect(page).toHaveURL(/methodArchived=1/);
      await expect(archivedList(page)).toBeVisible();
      await expect(archivedRows(page)).toHaveCount(3);
      await expect(line(page)).toHaveText(/^3 archived payment methods/);
      await expect(hideButton(page)).toBeVisible();

      const wallet = await openMethod(page, "Old wallet pay");
      await deleteToggle(wallet).click();
      await expect(wallet.getByText("Delete Old wallet pay? It has no transactions.", { exact: true })).toBeVisible();
      await plainShot(page, "archived-unused");
      await deleteButton(wallet).click();
      await expect(notice(page, "Payment method deleted.")).toHaveText("Payment method deleted.");
      await expect(page).toHaveURL(/methodDeleted=1/);
      await expect(archivedList(page)).toBeVisible();
      await expect(archivedRows(page)).toHaveCount(2);
      await expect(addButton(page)).toBeFocused();

      await page.getByRole("link", { name: "Accounts", exact: true }).filter({ visible: true }).click();
      await expect(page).toHaveURL(/\/accounts/);
      await page.goBack();
      await expect(page).toHaveURL(/\/settings/);
      await expect(line(page)).toHaveText(lineHidden);
      await expect(archivedList(page)).toHaveCount(0);

      await showArchivedMethods(page);
      await page.reload();
      await waitForHydration(showButton(page));
      await expect(archivedList(page)).toHaveCount(0);
      await expect(line(page)).toHaveText(lineHidden);
    });

    test("9 deleting the last archived method removes the line and the group, and keeps the active rows", async ({ page, request }) => {
      await world(request, { active: ACTIVE_THREE, archived: ["Old debit card"] });
      await page.goto("/settings");
      await showArchivedMethods(page);
      const drawer = await openMethod(page, "Old debit card");
      await deleteToggle(drawer).click();
      await deleteButton(drawer).click();
      await expect(notice(page, "Payment method deleted.")).toBeVisible();
      await expect(drawer).toBeHidden();
      await expect(section(page).locator(".settings-archived")).toHaveCount(0);
      await expect(archivedList(page)).toHaveCount(0);
      await expect(activeRows(page)).toHaveCount(3);
      await expectFits(page);
    });

    test("10 the Settings dialog: hidden, shown, and kept open through saves; closed at a new visit", async ({ page, request }) => {
      await world(request, { active: ACTIVE_THREE, archived: ARCHIVED_TWO });
      await openSettingsFromAccounts(page);
      await expect(archivedList(page)).toHaveCount(0);
      await section(page).evaluate((element) => element.scrollIntoView({ block: "start", behavior: "instant" }));
      await expect(line(page)).toHaveText(lineHidden);
      await plainShot(page, "dialog-hidden");

      await showArchivedMethods(page);
      await plainShot(page, "dialog-shown");

      const rename = await openMethod(page, "Pocket cash");
      await rename.getByLabel("Method name").fill("Pocket cash two");
      await rename.getByRole("button", { name: "Rename", exact: true }).click();
      await expect(page).toHaveURL(/methodSaved=1/);
      await expect(page.locator(".settings-dialog[open]")).toBeVisible();
      await expect(archivedList(page)).toBeVisible();

      const travel = await openMethod(page, "Travel card");
      await archiveToggle(travel).click();
      await archiveCheck(travel).check();
      await archiveSubmit(travel).click();
      await expect(page).toHaveURL(/methodArchived=1/);
      const status = page.locator(".settings-dialog[open]").getByRole("status").filter({ hasText: "Payment method archived." });
      await expect(status).toBeInViewport();
      await expect(addButton(page)).toBeFocused();
      await expect(archivedList(page)).toBeVisible();
      await expect(archivedRows(page)).toHaveCount(3);
      await plainShot(page, "dialog-just-archived");

      const wallet = await openMethod(page, "Old wallet pay");
      await deleteToggle(wallet).click();
      await deleteButton(wallet).click();
      await expect(notice(page, "Payment method deleted.")).toBeVisible();
      await expect(page.locator(".settings-dialog[open]")).toBeVisible();
      await expect(archivedList(page)).toBeVisible();
      await expect(archivedRows(page)).toHaveCount(2);

      await page.getByRole("button", { name: "Close Settings", exact: true }).click();
      await expect(page.locator(".settings-dialog[open]")).toHaveCount(0);
      await openSettingsFromAccounts(page);
      await expect(archivedList(page)).toHaveCount(0);
      await expect(line(page)).toHaveText(lineHidden);
    });
  });
}

// LAST: a used method is the only one that cannot be deleted, so it is the last test of the file. Its state is set here only.
test("11 an archived method with a transaction: the note, no Delete, and Escape returns focus to its row at each width", async ({ page, request }) => {
  const ids = await world(request, { active: [...ACTIVE_THREE, "Old debit card"], archived: ["Old wallet pay"] });
  await post(request, ids["Old debit card"]);
  await archive(request, ids["Old debit card"]);

  for (const viewport of VIEWPORTS) {
    await page.setViewportSize(viewport);
    await page.goto("/settings");
    await showArchivedMethods(page);
    const row = methodRow(page, "Old debit card");
    await waitForHydration(row);
    await row.click();
    const drawer = drawerOf(page, "Old debit card");
    await expect(drawer).toBeVisible();
    await expect(drawer.getByText(ARCHIVED_NOTE, { exact: true })).toBeVisible();
    await expect(deleteToggle(drawer)).toHaveCount(0);
    await expect(deleteButton(drawer)).toHaveCount(0);
    await expect(drawer.getByRole("button", { name: /restore/i })).toHaveCount(0);
    await expectFits(page);
    await plainShot(page, "archived-used");

    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
    await expect(row).toBeFocused();
    await expect(archivedList(page)).toBeVisible();
    await expectFits(page);
  }
});
