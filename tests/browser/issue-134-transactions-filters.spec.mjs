import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { APP_ORIGIN, AUTH_STATE_PATH } from "./constants.mjs";
import { waitForHydration } from "./hydration.mjs";

// #134: the Transactions list filters by category and by account, both in the URL. The Filters popover (desktop) and
// bottom sheet (phone) hold six controls and must lay out cleanly. Fixture: synthetic rows created through the API in
// this run's own owner's data (local Supabase only). Screenshots go to the local notes folder.
const SUPABASE_URL = process.env.LOCAL_SUPABASE_URL ?? "";
const PUBLISHABLE_KEY = process.env.LOCAL_SUPABASE_PUBLISHABLE_KEY ?? "";
const OWNER_ID = process.env.FAYLO_BROWSER_TEST_OWNER_ID ?? "";
const SHOTS = path.join(os.homedir(), ".cache", "faylo-redesign-notes", "134-shots");
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
// Short phones: the bottom sheet must still reach Apply filters inside the viewport.
const SHORT_PHONE = { width: 390, height: 667 };
const TINY_PHONE = { width: 320, height: 568 };
const NOTE = "Synthetic Issue 134 browser fixture; not real financial data.";

function tokyoToday() {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const get = (type) => parts.find((part) => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

function shiftMonthStart(value, months) {
  const date = new Date(`${value.slice(0, 7)}-01T00:00:00.000Z`);
  date.setUTCMonth(date.getUTCMonth() + months);
  return date.toISOString().slice(0, 10);
}

// A past month, so no fixture row is future-dated.
const MONTH = shiftMonthStart(`${tokyoToday().slice(0, 7)}-01`, -3);
const DAY = (day) => `${MONTH.slice(0, 7)}-${String(day).padStart(2, "0")}`;
const ACCOUNT_SUFFIX = OWNER_ID.slice(0, 8);
const NAMES = {
  main: `Issue 134 main ${ACCOUNT_SUFFIX}`,
  savings: `Issue 134 savings ${ACCOUNT_SUFFIX}`,
  everyday: `Issue 134 everyday ${ACCOUNT_SUFFIX}`,
  card: `Issue 134 card ${ACCOUNT_SUFFIX}`,
  groceries: `Issue 134 groceries ${ACCOUNT_SUFFIX}`,
  archived: `Issue 134 old pantry ${ACCOUNT_SUFFIX}`,
  salary: `Issue 134 salary ${ACCOUNT_SUFFIX}`,
};

// A transfer row is titled by its accounts: source, then destination.
const TRANSFER_TITLE = `${NAMES.main} → ${NAMES.savings}`;

// The ids the tests navigate with, read from the fixture once in beforeAll.
const state = {};

async function apiJson(request, pathName, token, body = undefined, method = undefined) {
  const response = await request.fetch(`${SUPABASE_URL}${pathName}`, {
    method: method ?? (body === undefined ? "GET" : "POST"),
    headers: {
      apikey: PUBLISHABLE_KEY,
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(body === undefined ? {} : { Prefer: "return=representation" }),
    },
    ...(body === undefined ? {} : { data: body }),
  });
  const text = await response.text();
  let value;
  try {
    value = text.length > 0 ? JSON.parse(text) : null;
  } catch {
    value = text;
  }
  if (!response.ok()) throw new Error(`${pathName} failed (${response.status()}): ${JSON.stringify(value)}`);
  return value;
}

async function ownerAccessToken() {
  const authState = JSON.parse(await readFile(path.resolve(process.cwd(), AUTH_STATE_PATH), "utf8"));
  const cookie = authState.cookies.find((item) => item.value.startsWith("base64-"));
  assert.ok(cookie, "the local synthetic owner session must exist");
  const session = JSON.parse(Buffer.from(cookie.value.slice("base64-".length), "base64url").toString("utf8"));
  assert.equal(session.user.id, OWNER_ID);
  return session.access_token;
}

async function idOf(request, token, table, name) {
  const rows = await apiJson(request, `/rest/v1/${table}?select=id&name=eq.${encodeURIComponent(name)}`, token);
  assert.equal(rows.length, 1, `${table} ${name} must exist once`);
  return rows[0].id;
}

test.beforeAll(async ({ request }) => {
  assert.ok(new URL(SUPABASE_URL).hostname === "127.0.0.1" || new URL(SUPABASE_URL).hostname === "localhost", "browser fixtures must use local Supabase only");
  assert.ok(PUBLISHABLE_KEY.length > 0 && OWNER_ID.length > 0, "local Supabase key and owner id are required");
  const token = await ownerAccessToken();
  const existing = await apiJson(request, `/rest/v1/accounts?select=id&name=eq.${encodeURIComponent(NAMES.main)}`, token);
  if (existing.length === 0) {
    await apiJson(request, "/rest/v1/accounts", token, [
      { user_id: OWNER_ID, name: NAMES.main, account_kind: "bank", currency_code: "JPY", opening_balance: "100000", opening_as_of: shiftMonthStart(MONTH, -1) },
      { user_id: OWNER_ID, name: NAMES.savings, account_kind: "bank", currency_code: "JPY", opening_balance: "0", opening_as_of: shiftMonthStart(MONTH, -1) },
    ]);
    const main = await idOf(request, token, "accounts", NAMES.main);
    await apiJson(request, "/rest/v1/payment_methods", token, [
      { user_id: OWNER_ID, name: NAMES.everyday, method_kind: "debit_card", linked_account_id: main },
      { user_id: OWNER_ID, name: NAMES.card, method_kind: "credit_card", linked_account_id: null },
    ]);
    await apiJson(request, "/rest/v1/categories", token, [
      { user_id: OWNER_ID, kind: "expense", name: NAMES.groceries },
      { user_id: OWNER_ID, kind: "income", name: NAMES.salary },
      { user_id: OWNER_ID, kind: "expense", name: NAMES.archived },
    ]);
    // Archived: it stays selectable (older transactions use it), listed after the active categories.
    const archivedId = await idOf(request, token, "categories", NAMES.archived);
    await apiJson(request, `/rest/v1/categories?id=eq.${archivedId}`, token, { archived_at: new Date().toISOString() }, "PATCH");
    const everyday = await idOf(request, token, "payment_methods", NAMES.everyday);
    const card = await idOf(request, token, "payment_methods", NAMES.card);
    const groceries = await idOf(request, token, "categories", NAMES.groceries);
    const salary = await idOf(request, token, "categories", NAMES.salary);
    const savings = await idOf(request, token, "accounts", NAMES.savings);
    const post = (fields) => apiJson(request, "/rest/v1/rpc/post_transaction", token, {
      p_idempotency_key: randomUUID(),
      p_amount: null,
      p_currency_code: null,
      p_category_id: null,
      p_payment_method_id: null,
      p_entries: [],
      p_source: "manual",
      p_merchant: null,
      p_note: NOTE,
      p_adjustment_reason: null,
      p_occurred_at: null,
      ...fields,
    });
    // Groceries paid from the everyday debit card (main account), and on the credit card (no account entry).
    await post({ p_transaction_kind: "expense", p_occurred_on: DAY(5), p_amount: "1000", p_currency_code: "JPY", p_category_id: groceries, p_payment_method_id: everyday, p_entries: [{ account_id: main, amount: "-1000", currency_code: "JPY" }], p_merchant: "Issue 134 market" });
    await post({ p_transaction_kind: "expense", p_occurred_on: DAY(6), p_amount: "2000", p_currency_code: "JPY", p_category_id: groceries, p_payment_method_id: card, p_merchant: "Issue 134 card shop" });
    // Salary into the main account, and a transfer from main to savings (both sides are the main or savings account).
    await post({ p_transaction_kind: "income", p_occurred_on: DAY(7), p_amount: "3000", p_currency_code: "JPY", p_category_id: salary, p_payment_method_id: everyday, p_entries: [{ account_id: main, amount: "3000", currency_code: "JPY" }], p_merchant: "Issue 134 salary pay" });
    await post({ p_transaction_kind: "transfer", p_occurred_on: DAY(8), p_entries: [
      { account_id: main, amount: "-500", currency_code: "JPY" },
      { account_id: savings, amount: "500", currency_code: "JPY" },
    ], p_note: "Issue 134 transfer to savings" });
  }
  state.token = token;
  state.main = await idOf(request, token, "accounts", NAMES.main);
  state.savings = await idOf(request, token, "accounts", NAMES.savings);
  state.groceries = await idOf(request, token, "categories", NAMES.groceries);
  await mkdir(SHOTS, { recursive: true });
});

async function openTransactions(page, query = "") {
  await page.goto(`${APP_ORIGIN}/transactions${query}`);
  await expect(page.locator("header.app-header")).toHaveCount(1);
  await expect(page.getByRole("heading", { name: "Transactions", exact: true })).toBeVisible();
}

async function openFilters(page) {
  await waitForHydration(page.locator("#filter-btn"));
  await page.locator("#filter-btn").click();
  await expect(page.locator("#transaction-filter-pop")).toBeVisible();
}

async function shot(page, name, size) {
  await page.screenshot({ path: path.join(SHOTS, `${name}-${size.width}x${size.height}.png`), fullPage: false });
}

test.describe.configure({ mode: "serial" });

for (const size of [DESKTOP, PHONE, SHORT_PHONE, TINY_PHONE]) {
  const phone = size.width <= 700;
  const label = `${size.width}x${size.height}`;

  test.describe(`at ${label}`, () => {
    test.use({ viewport: size });

    test(`a filtered URL opens the same filtered list (${label})`, async ({ page }) => {
      await openTransactions(page, `?category=${state.groceries}&account=${state.main}`);
      await expect(page.getByText("Issue 134 market", { exact: true })).toBeVisible();
      await expect(page.getByText("Issue 134 card shop", { exact: true })).toHaveCount(0);
      await expect(page.getByText("Issue 134 salary pay", { exact: true })).toHaveCount(0);
      await expect(page.getByText(TRANSFER_TITLE, { exact: true })).toHaveCount(0);
      await expect(page.getByRole("group", { name: "Active transaction filters", exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: `Remove Category: Issue 134 groceries ${ACCOUNT_SUFFIX} filter`, exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: `Remove Account: Issue 134 main ${ACCOUNT_SUFFIX} filter`, exact: true })).toBeVisible();
    });

    test(`the account filter matches a transfer by either side (${label})`, async ({ page }) => {
      await openTransactions(page, `?account=${state.savings}`);
      await expect(page.getByText(TRANSFER_TITLE, { exact: true })).toBeVisible();
      await expect(page.getByText("Issue 134 market", { exact: true })).toHaveCount(0);
      await expect(page.getByText("Issue 134 card shop", { exact: true })).toHaveCount(0);
    });

    test(`chips add from the popover and remove one at a time (${label})`, async ({ page }) => {
      await openTransactions(page);
      await openFilters(page);
      await page.getByLabel("Category", { exact: true }).selectOption({ label: `Issue 134 groceries ${ACCOUNT_SUFFIX}` });
      await page.getByLabel("Account", { exact: true }).selectOption({ label: `Issue 134 main ${ACCOUNT_SUFFIX}` });
      await page.locator("#transaction-filter-pop button.tx-button-primary").click();
      await expect(page).toHaveURL(new RegExp(`category=${state.groceries}`));
      await expect(page).toHaveURL(new RegExp(`account=${state.main}`));
      expect(new URL(page.url()).searchParams.get("category")).toBe(state.groceries);
      expect(new URL(page.url()).searchParams.get("account")).toBe(state.main);
      await expect(page.getByRole("button", { name: `Remove Account: Issue 134 main ${ACCOUNT_SUFFIX} filter`, exact: true })).toBeVisible();

      await page.getByRole("button", { name: `Remove Account: Issue 134 main ${ACCOUNT_SUFFIX} filter`, exact: true }).click();
      await expect(page).not.toHaveURL(/account=/);
      await expect(page).toHaveURL(new RegExp(`category=${state.groceries}`));
      await expect(page.getByRole("button", { name: `Remove Account: Issue 134 main ${ACCOUNT_SUFFIX} filter`, exact: true })).toHaveCount(0);
      await expect(page.getByRole("button", { name: `Remove Category: Issue 134 groceries ${ACCOUNT_SUFFIX} filter`, exact: true })).toBeVisible();
    });

    test(`an unknown or malformed category follows the invalid-filter state (${label})`, async ({ page }) => {
      await openTransactions(page, "?category=not-a-uuid");
      await expect(page.getByRole("alert").filter({ hasText: "This category filter is no longer available. Remove it to see your transactions." })).toBeVisible();
      await expect(page.getByText("Issue 134 market", { exact: true })).toHaveCount(0);
      await openTransactions(page, "?category=99999999-9999-4999-8999-999999999999");
      await expect(page.getByRole("alert").filter({ hasText: "This category filter is no longer available" })).toBeVisible();
      await expect(page.getByRole("button", { name: "Remove Unknown category filter", exact: true })).toBeVisible();
      await openTransactions(page, "?account=99999999-9999-4999-8999-999999999999");
      await expect(page.getByRole("alert").filter({ hasText: "This account filter is no longer available. Remove it to see your transactions." })).toBeVisible();
      // A real date or search error keeps its own message.
      await openTransactions(page, "?from=2026-12-22&to=2026-12-01");
      await expect(page.getByRole("alert").filter({ hasText: "Search or date range is invalid" })).toBeVisible();
      await expect(page.getByRole("alert").filter({ hasText: "no longer available" })).toHaveCount(0);
    });

    test(`an archived category is listed last, marked, and still selectable (${label})`, async ({ page }) => {
      await openTransactions(page);
      await openFilters(page);
      const options = await page.getByLabel("Category", { exact: true }).locator("option").allTextContents();
      const archivedLabel = `${NAMES.archived} (archived)`;
      expect(options.at(-1)).toBe(archivedLabel);
      expect(options.indexOf(NAMES.groceries)).toBeLessThan(options.indexOf(archivedLabel));
      await page.getByLabel("Category", { exact: true }).selectOption({ label: archivedLabel });
      await page.locator("#transaction-filter-pop button.tx-button-primary").click();
      await expect(page.getByRole("button", { name: `Remove Category: ${NAMES.archived} filter`, exact: true })).toBeVisible();
    });

    test(`the popover holds six controls without overflow and sits above the list (${label})`, async ({ page }) => {
      await openTransactions(page);
      await openFilters(page);
      const popover = page.locator("#transaction-filter-pop");
      const pop = await popover.boundingBox();
      assert.ok(pop, "popover must have a box");
      const box = async (locator) => {
        const value = await locator.boundingBox();
        assert.ok(value, "control must have a box");
        return value;
      };
      const controls = {
        type: await box(page.locator("#transaction-kind-filter")),
        status: await box(page.locator("#transaction-status-filter")),
        category: await box(page.locator("#transaction-category-filter")),
        account: await box(page.locator("#transaction-account-filter")),
        from: await box(page.locator("#transaction-from")),
        through: await box(page.locator("#transaction-to")),
        clear: await box(popover.locator('button[name="clear"]')),
        apply: await box(popover.locator("button.tx-button-primary")),
      };
      const right = (value) => value.x + value.width;

      // No horizontal overflow in the popover, and every control inside its right edge.
      const overflow = await popover.evaluate((element) => element.scrollWidth - element.clientWidth);
      expect(overflow).toBeLessThanOrEqual(0);
      for (const name of ["type", "status", "category", "account", "from", "through"]) {
        expect(right(controls[name]), `${name} inside the popover`).toBeLessThanOrEqual(right(pop) - 1);
        expect(controls[name].x, `${name} inside the popover left edge`).toBeGreaterThanOrEqual(pop.x + 1);
      }

      // Every control has the 44px touch height; the date inputs and selects are native but styled to match.
      if (phone) {
        for (const name of ["type", "status", "category", "account", "from", "through", "clear", "apply"]) {
          expect(controls[name].height, `${name} height on phone`).toBeGreaterThanOrEqual(44);
        }
        const switchBox = await box(page.locator(".tx-switch"));
        expect(switchBox.height).toBeGreaterThanOrEqual(44);
        // Phone is one column: every field starts at the sheet's content edge.
        expect(Math.abs(controls.from.x - controls.type.x)).toBeLessThanOrEqual(1);
        expect(Math.abs(controls.through.x - controls.type.x)).toBeLessThanOrEqual(1);
        // The sheet fits the viewport, and Apply filters is reachable: scrolled to the end of the sheet, it is inside the viewport.
        const viewport = page.viewportSize();
        assert.ok(viewport, "viewport size is known");
        expect(pop.y, "sheet top is on screen").toBeGreaterThanOrEqual(0);
        expect(pop.y + pop.height, "sheet bottom is on screen").toBeLessThanOrEqual(viewport.height);
        await popover.evaluate((element) => { element.scrollTop = element.scrollHeight; });
        const applyAtEnd = await box(popover.locator("button.tx-button-primary"));
        expect(applyAtEnd.y + applyAtEnd.height, "Apply filters bottom is on screen").toBeLessThanOrEqual(viewport.height);
        expect(applyAtEnd.y, "Apply filters top is on screen").toBeGreaterThanOrEqual(0);
        await expect(popover.locator("button.tx-button-primary")).toBeInViewport();
      } else {
        // Desktop is two columns: From and Through line up with Type and Status, edge for edge.
        expect(Math.abs(controls.from.x - controls.type.x)).toBeLessThanOrEqual(1);
        expect(Math.abs(controls.through.x - controls.status.x)).toBeLessThanOrEqual(1);
        expect(Math.abs(right(controls.through) - right(controls.status))).toBeLessThanOrEqual(1);
        expect(Math.abs(controls.category.x - controls.type.x)).toBeLessThanOrEqual(1);
        expect(Math.abs(controls.account.x - controls.status.x)).toBeLessThanOrEqual(1);
        // Clear and Apply are compact, not the full width of the popover.
        expect(controls.clear.width).toBeLessThanOrEqual(80);
        expect(controls.apply.width).toBeLessThanOrEqual(130);
      }

      // The selects draw no native arrow; the chevron is ours. The date inputs stay native.
      for (const id of ["#transaction-kind-filter", "#transaction-status-filter", "#transaction-category-filter", "#transaction-account-filter"]) {
        const appearance = await page.locator(id).evaluate((element) => getComputedStyle(element).appearance);
        expect(appearance, `${id} has no native arrow`).toBe("none");
      }
      await expect(page.locator("#transaction-from")).toHaveAttribute("type", "date");
      await expect(page.locator("#transaction-to")).toHaveAttribute("type", "date");

      // Fully on screen and not under the sidebar: the element at its top-left corner is the popover itself.
      expect(pop.x, "popover starts inside the viewport").toBeGreaterThanOrEqual(0);
      const cornerInPopover = await page.evaluate(({ x, y }) => Boolean(document.elementFromPoint(x, y)?.closest("#transaction-filter-pop")), { x: pop.x + 16, y: pop.y + 16 });
      expect(cornerInPopover, "the popover's top-left corner is not covered by the sidebar or the list").toBe(true);

      // A clear edge: a visible border, and the popover is the top element where it overlaps the list.
      const borderWidth = await popover.evaluate((element) => getComputedStyle(element).borderTopWidth);
      const borderColor = await popover.evaluate((element) => getComputedStyle(element).borderTopColor);
      expect(borderWidth).toBe("1px");
      expect(borderColor).not.toBe("rgba(0, 0, 0, 0)");
      const topAtCenter = await page.evaluate(({ x, y }) => {
        const element = document.elementFromPoint(x, y);
        return Boolean(element?.closest("#transaction-filter-pop"));
      }, { x: pop.x + pop.width / 2, y: pop.y + Math.min(pop.height - 4, 60) });
      expect(topAtCenter).toBe(true);

      await shot(page, "filters-open", size);
    });

    test(`the filtered and invalid states are saved for comparison (${label})`, async ({ page }) => {
      await openTransactions(page, `?category=${state.groceries}&account=${state.main}`);
      await expect(page.getByText("Issue 134 market", { exact: true })).toBeVisible();
      await shot(page, "filtered", size);
      await openTransactions(page, "?category=not-a-uuid");
      await expect(page.getByRole("alert").filter({ hasText: "This category filter is no longer available" })).toBeVisible();
      await shot(page, "invalid-filters", size);
    });

    // Wrap-up S14: on a phone the Filters sheet is modal and holds the page scroll; on a wider screen the popover does not.
    test(`S14: Filters holds the page scroll only on a phone sheet (${label})`, async ({ page }) => {
      await openTransactions(page);
      const pageOverflow = () => page.evaluate(() => document.documentElement.style.overflow);
      const before = await pageOverflow();
      await openFilters(page);
      expect(await pageOverflow()).toBe(phone ? "hidden" : before);
      await page.keyboard.press("Escape");
      await expect(page.locator("#transaction-filter-pop")).toBeHidden();
      expect(await pageOverflow()).toBe(before);
    });

    // Wrap-up B2: closing the panel by Escape, Close or Apply returns focus to Filters, opening moves focus into the panel,
    // and on a phone the sheet holds Tab.
    test(`Filters: focus moves into the panel and returns to Filters on Escape, Close and Apply (${label})`, async ({ page }) => {
      await openTransactions(page);
      const filtersButton = page.locator("#filter-btn");
      const popover = page.locator("#transaction-filter-pop");
      await openFilters(page);
      await expect(page.locator("#transaction-kind-filter")).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(popover).toBeHidden();
      await expect(filtersButton).toBeFocused();

      await openFilters(page);
      await page.getByRole("button", { name: "Close filters" }).click();
      await expect(popover).toBeHidden();
      await expect(filtersButton).toBeFocused();

      await openFilters(page);
      await page.locator("#transaction-kind-filter").selectOption("expense");
      await page.getByRole("button", { name: "Apply filters" }).click();
      await expect(page).toHaveURL((url) => url.searchParams.get("kind") === "expense");
      await expect(popover).toBeHidden();
      await expect(filtersButton).toBeFocused();

      if (phone) {
        await openFilters(page);
        await page.getByRole("button", { name: "Close filters" }).focus();
        await page.keyboard.press("Shift+Tab");
        await expect(page.getByRole("button", { name: "Apply filters" })).toBeFocused();
        await page.keyboard.press("Tab");
        await expect(page.getByRole("button", { name: "Close filters" })).toBeFocused();
        await page.keyboard.press("Escape");
        await expect(filtersButton).toBeFocused();
      }
    });
  });
}

// R3: Apply with unchanged filters closes the panel and focuses Filters, but a later filter change from elsewhere (the
// sidebar's Transactions link) must not pull focus back to Filters.
test("Apply with unchanged filters does not pull focus to Filters on a later navigation", async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await openTransactions(page, "?kind=expense");
  await openFilters(page);
  await page.getByRole("button", { name: "Apply filters" }).click();
  await expect(page.locator("#transaction-filter-pop")).toBeHidden();
  await expect(page.locator("#filter-btn")).toBeFocused();
  await page.locator("a.sidebar-link", { hasText: "Transactions" }).click();
  await expect(page).toHaveURL((url) => !url.searchParams.has("kind"));
  await expect(page.locator("#filter-count")).toHaveCount(0);
  await expect(page.locator("#filter-btn")).not.toBeFocused();
});
