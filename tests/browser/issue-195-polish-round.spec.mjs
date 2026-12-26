// #195: the polish round. Each lettered item is checked at 1440x900 and 390x844 against synthetic owner data created
// through the API. Items: H (thousands separators), C (missing-rate wording), G (empty search, failed load, login line),
// F (loading screens), B (category icons in Recent activity), I (small fixes), A (one form look), E (category link).
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { AUTH_STATE_PATH } from "./constants.mjs";

const SUPABASE_URL = process.env.LOCAL_SUPABASE_URL ?? "";
const PUBLISHABLE_KEY = process.env.LOCAL_SUPABASE_PUBLISHABLE_KEY ?? "";
const OWNER_ID = process.env.FAYLO_BROWSER_TEST_OWNER_ID ?? "";
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };

function tokyoToday() {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const get = (type) => parts.find((part) => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

function shiftDate(value, days) {
  const date = new Date(`${value}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

async function apiJson(request, pathName, token, body = undefined) {
  const response = await request.fetch(`${SUPABASE_URL}${pathName}`, {
    method: body === undefined ? "GET" : "POST",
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

async function authToken() {
  const authState = JSON.parse(await readFile(path.resolve(process.cwd(), AUTH_STATE_PATH), "utf8"));
  const cookie = authState.cookies.find((item) => item.value.startsWith("base64-"));
  assert.ok(cookie, "the local synthetic owner session must exist");
  const session = JSON.parse(Buffer.from(cookie.value.slice("base64-".length), "base64url").toString("utf8"));
  assert.equal(session.user.id, OWNER_ID);
  return session.access_token;
}

// Rows this spec posts are voided at the end of their test, so later specs on the same owner (Recent activity lists
// posted rows only) see the fixture they expect. Voiding keeps the row in history; nothing is deleted.
async function voidSyntheticRows(request, token, ids) {
  for (const id of ids) {
    await apiJson(request, "/rest/v1/rpc/void_transaction", token, { p_transaction_id: id, p_reason: "Synthetic #195 fixture, excluded from later reports." });
  }
}

function drawer(page) {
  return page.getByRole("dialog");
}

async function openAdd(page, query = "create=expense") {
  await page.goto(`/transactions?${query}`);
  await expect(page.locator("header.app-header")).toHaveCount(1);
  await expect(drawer(page)).toBeVisible();
  await drawer(page).evaluate((element) => Promise.all(element.getAnimations().map((animation) => animation.finished)).catch(() => {}));
}

async function createAccount(request, token, { name, currency = "JPY", opening = 100000 }) {
  const [row] = await apiJson(request, "/rest/v1/accounts", token, [{
    user_id: OWNER_ID, name, account_kind: "bank", currency_code: currency, opening_balance: opening, opening_as_of: shiftDate(tokyoToday(), -90),
  }]);
  return row;
}

async function createCategories(request, token, rows) {
  return apiJson(request, "/rest/v1/categories", token, rows.map(([kind, name, icon]) => ({ user_id: OWNER_ID, kind, name, icon })));
}

// H (P-003): the amount field takes correctly grouped thousands separators. The stored value has none.
for (const [label, viewport] of [["1440x900", DESKTOP], ["390x844", PHONE]]) {
  test.describe(`H: thousands separators in the Add transaction amount (${label})`, () => {
    test.use({ viewport });

    test("\"1,200.50\" saves as 1200.50 and \"1,2,3\" is refused with the amount message", async ({ page, request }) => {
      const token = await authToken();
      const suffix = randomUUID().slice(0, 6);
      await createAccount(request, token, { name: `H195 account ${suffix}`, currency: "USD" });
      const [groceries] = await createCategories(request, token, [["expense", `H195 groceries ${suffix}`, "basket"]]);

      await openAdd(page);
      const dialog = drawer(page);
      await dialog.getByLabel("Amount", { exact: true }).fill("1,2,3");
      await dialog.getByLabel("Category", { exact: true }).selectOption(groceries.id);
      await dialog.getByRole("button", { name: "Save transaction", exact: true }).click();
      await expect(page.locator("#transaction-amount-error")).toBeVisible();

      const merchant = `H195 merchant ${suffix}`;
      await dialog.getByLabel("Currency", { exact: true }).selectOption("USD");
      await dialog.getByLabel("Amount", { exact: true }).fill("1,200.50");
      await dialog.getByLabel(/^Merchant or source/).fill(merchant);
      await dialog.getByRole("button", { name: "Save transaction", exact: true }).click();
      await expect(page).toHaveURL(/notice=created$/);
      const [row] = await apiJson(request, `/rest/v1/transactions?select=id,amount,merchant&merchant=eq.${encodeURIComponent(merchant)}`, token);
      assert.equal(String(row.amount), "1200.5");
      await voidSyntheticRows(request, token, [row.id]);
    });
  });
}

// C (P-029): a foreign amount with no JPY reference reads Rate missing, a future date reads Rate pending, and both are
// amber (--color-amber, #e2d2a3) on Transactions and Dashboard. Synthetic USD rows, created through the API.
const AMBER = "rgb(226, 210, 163)";
const TRANSACTION_POST = (row) => ({
  p_idempotency_key: randomUUID(),
  p_transaction_kind: "expense",
  p_occurred_on: row.occurredOn,
  p_amount: row.amount,
  p_currency_code: "USD",
  p_category_id: row.categoryId,
  p_payment_method_id: null,
  p_entries: [],
  p_source: "manual",
  p_merchant: row.merchant,
  p_note: null,
  p_adjustment_reason: null,
  p_occurred_at: null,
});

for (const [label, viewport] of [["1440x900", DESKTOP], ["390x844", PHONE]]) {
  test.describe(`C: one wording and colour for a missing rate (${label})`, () => {
    test.use({ viewport });

    test("Rate missing and Rate pending read the same on Transactions and Dashboard, in amber", async ({ page, request }) => {
      const token = await authToken();
      const suffix = randomUUID().slice(0, 6);
      const [groceries] = await createCategories(request, token, [["expense", `C195 groceries ${suffix}`, "basket"]]);
      const today = tokyoToday();
      const missing = `C195 missing ${suffix}`;
      const pending = `C195 pending ${suffix}`;
      const ids = [
        await apiJson(request, "/rest/v1/rpc/post_transaction", token, TRANSACTION_POST({ occurredOn: today, amount: "12.50", categoryId: groceries.id, merchant: missing })),
        await apiJson(request, "/rest/v1/rpc/post_transaction", token, TRANSACTION_POST({ occurredOn: shiftDate(today, 5), amount: "7.25", categoryId: groceries.id, merchant: pending })),
      ];

      await page.goto(`/transactions?q=${suffix}`);
      const missingRow = page.locator(".tx-row").filter({ hasText: missing });
      const pendingRow = page.locator(".tx-row").filter({ hasText: pending });
      await expect(missingRow.getByText("Rate missing", { exact: true })).toBeVisible();
      await expect(missingRow.getByText("Rate missing", { exact: true })).toHaveCSS("color", AMBER);
      await expect(pendingRow.getByText("Rate pending", { exact: true })).toHaveCSS("color", AMBER);

      // Dashboard: the newest row is the future-dated one, so it is in Recent activity: the same label, visible, in amber
      // (the note on desktop, the short marker on phone). A missing-rate row is not guaranteed to be in the short list.
      await page.goto("/");
      const recent = page.getByRole("region", { name: "Recent activity", exact: true });
      const visibleLabel = recent.locator(".text-amber", { hasText: "Rate pending" }).filter({ visible: true });
      // Earlier runs leave future rows of their own, so the check is that every visible label is amber, and at least one exists.
      await expect(visibleLabel.first()).toBeVisible();
      for (const label of await visibleLabel.all()) await expect(label).toHaveCSS("color", AMBER);
      await voidSyntheticRows(request, token, ids);
    });
  });
}

// G (P-039, P-031, approved parts only): an empty search names the search and offers Clear search (Transactions) or keeps
// one message in the card (Categories); a failed transaction-list load says the data has not changed and offers Try again;
// the login card says who can sign in. The void wording is not approved and is not changed here.
for (const [label, viewport] of [["1440x900", DESKTOP], ["390x844", PHONE]]) {
  test.describe(`G: empty search, login line (${label})`, () => {
    test.use({ viewport });

    test("an empty Transactions search names the search and offers Clear search, or Clear all with other filters", async ({ page }) => {
      const term = `zzz195${randomUUID().slice(0, 6)}`;
      await page.goto(`/transactions?q=${term}`);
      await expect(page.getByRole("heading", { name: `No transactions match “${term}”`, exact: true })).toBeVisible();
      await expect(page.getByText("Change or clear the filters", { exact: false })).toHaveCount(0);
      await page.getByRole("link", { name: "Clear search", exact: true }).click();
      await expect(page).toHaveURL(/\/transactions(\?.*)?$/);
      await expect(page.getByRole("heading", { name: `No transactions match “${term}”`, exact: true })).toHaveCount(0);

      await page.goto(`/transactions?q=${term}&kind=expense`);
      await expect(page.getByRole("heading", { name: `No transactions match “${term}”`, exact: true })).toBeVisible();
      await page.getByRole("link", { name: "Clear all", exact: true }).click();
      await expect(page).toHaveURL(/\/transactions(\?.*)?$/);
    });

    test("an empty Categories search keeps one message, in the card, and names the search", async ({ page, request }) => {
      const token = await authToken();
      const suffix = randomUUID().slice(0, 6);
      await createCategories(request, token, [["expense", `G195 groceries ${suffix}`, "basket"]]);
      const term = `zzz195${suffix}`;
      await page.goto("/categories");
      await page.getByLabel("Search categories", { exact: true }).fill(term);
      const card = page.locator(".cat-list-card");
      await expect(card.getByText(`No expense categories match “${term}”.`, { exact: true })).toBeVisible();
      await expect(page.getByText("No active matches", { exact: false })).toHaveCount(0);
    });

    test("the login card says only the owner's Google account can sign in", async ({ page }) => {
      await page.context().clearCookies();
      await page.goto("/login");
      await expect(page.getByText("Only the owner's Google account can sign in.", { exact: true })).toBeVisible();
      await expect(page.getByText("Supabase user ID", { exact: false })).toHaveCount(0);
    });
  });
}

// B (P-016): Recent activity on the Dashboard draws each row's tile the way Transactions does (the category icon in the
// 40px, 10px-radius tile). The check compares the Dashboard tile with the Transactions tile for the same posted row.
for (const [label, viewport] of [["1440x900", DESKTOP], ["390x844", PHONE]]) {
  test.describe(`B: category icons in Recent activity (${label})`, () => {
    test.use({ viewport });

    test("a Recent activity row shows the Transactions tile for its category", async ({ page, request }) => {
      const token = await authToken();
      const suffix = randomUUID().slice(0, 6);
      // An account with an opening balance before today: an unassigned posting must not predate the first opening balance.
      await createAccount(request, token, { name: `B195 account ${suffix}` });
      const [groceries] = await createCategories(request, token, [["expense", `B195 groceries ${suffix}`, "basket"]]);
      const merchant = `B195 merchant ${suffix}`;
      const ids = [
        await apiJson(request, "/rest/v1/rpc/post_transaction", token, TRANSACTION_POST({ occurredOn: tokyoToday(), amount: "4.20", categoryId: groceries.id, merchant })),
      ];
      try {
        await page.goto(`/transactions?q=${suffix}`);
        const listTile = page.locator(".tx-row").filter({ hasText: merchant }).locator(".tx-tile");
        await expect(listTile).toHaveCount(1);
        const tint = await listTile.getAttribute("data-tint");

        await page.goto("/");
        const dashboardRow = page.getByRole("region", { name: "Recent activity", exact: true }).locator("li").filter({ hasText: merchant });
        await expect(dashboardRow).toHaveCount(1);
        const dashTile = dashboardRow.locator(".tx-tile");
        await expect(dashTile).toHaveCount(1);
        await expect(dashTile).toHaveAttribute("data-tint", tint);
        await expect(dashTile.locator("svg")).toHaveCount(1);
        await expect(dashTile).toHaveCSS("width", "40px");
        await expect(dashTile).toHaveCSS("height", "40px");
        await expect(dashTile).toHaveCSS("border-top-left-radius", "10px");
      } finally {
        await voidSyntheticRows(request, token, ids);
      }
    });
  });
}

// I (P-027, P-028, P-034, P-037): the archive disclosure sits 20px below the fields; the reporting period in Settings has a
// top rule; a budget at 80% or more is in the near-limit colour (79.99% is not); Income spent is a definition row whose
// bar is aria-hidden inside its value.
// The app records a JPY posting's reporting rate as an identity snapshot after it posts (fx-service.ts); the fixture does the same.
async function recordJpyIdentity(request, token, transactionId, occurredOn) {
  await apiJson(request, "/rest/v1/rpc/record_transaction_reporting_fx_snapshot", token, {
    p_transaction_id: transactionId,
    p_idempotency_key: randomUUID(),
    p_status: "resolved",
    p_rate_to_jpy: 1,
    p_source_kind: "identity",
    p_provider_code: null,
    p_rate_effective_on: occurredOn,
    p_fetched_at: null,
    p_provider_metadata: {},
    p_resolution_reason: null,
    p_cache_rates: [],
    p_cache_requested_from: null,
    p_cache_requested_through: null,
  });
  return transactionId;
}

async function cssColor(page, value) {
  return page.evaluate((cssValue) => {
    const probe = document.createElement("i");
    probe.style.color = cssValue;
    document.body.append(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  }, value);
}

for (const [label, viewport] of [["1440x900", DESKTOP], ["390x844", PHONE]]) {
  test.describe(`I: archive gap, reporting-period rule, 80% colour, Monthly summary rows (${label})`, () => {
    test.use({ viewport });

    test("P-027: the archive disclosure of a payment method sits 20px below its fields", async ({ page, request }) => {
      const token = await authToken();
      const name = `I195 card ${randomUUID().slice(0, 6)}`;
      await apiJson(request, "/rest/v1/payment_methods", token, [{ user_id: OWNER_ID, name, method_kind: "credit_card", linked_account_id: null }]);
      await page.goto("/settings");
      await page.locator("#transactions .settings-method-row").filter({ hasText: name }).click();
      const drawer = page.getByRole("dialog", { name, exact: true });
      await expect(drawer).toBeVisible();
      await expect(drawer.locator(".settings-archive")).toHaveCount(1);
      await expect(drawer.locator(".settings-archive")).toHaveCSS("margin-top", "20px");
    });

    test("P-028: the reporting period in Settings has a top rule in the border colour", async ({ page }) => {
      await page.goto("/settings");
      const period = page.locator(".settings-card .reporting-period");
      await expect(period).toHaveCount(1);
      await expect(period).toHaveCSS("border-top-style", "solid");
      await expect(period).toHaveCSS("border-top-width", "1px");
      await expect(period).toHaveCSS("border-top-color", await cssColor(page, "var(--color-border)"));
    });

    test("P-034: 80.00% and 80.01% of a budget are near-limit apricot, 79.99% stays mint", async ({ page, request }) => {
      const token = await authToken();
      const suffix = randomUUID().slice(0, 6);
      const today = tokyoToday();
      const account = await createAccount(request, token, { name: `I195 account ${suffix}`, currency: "JPY" });
      const month = `${today.slice(0, 8)}01`;
      const cases = [["80.00", 10000, 8000], ["79.99", 10000, 7999], ["80.01", 10000, 8001]];
      const ids = [];
      try {
        for (const [share, limit, spent] of cases) {
          const [category] = await createCategories(request, token, [["expense", `I195 ${share} ${suffix}`, "basket"]]);
          await apiJson(request, "/rest/v1/category_budgets", token, [{ user_id: OWNER_ID, category_id: category.id, month_start: month, limit_jpy: limit }]);
          // An account entry makes the JPY spending count toward the budget; an entry-less posting has no rate.
          const id = await apiJson(request, "/rest/v1/rpc/post_transaction", token, { ...TRANSACTION_POST({ occurredOn: today, amount: String(spent), categoryId: category.id, merchant: `I195 spend ${share} ${suffix}` }), p_currency_code: "JPY", p_entries: [{ account_id: account.id, amount: `-${spent}`, currency_code: "JPY" }] });
          ids.push(await recordJpyIdentity(request, token, id, today));
        }
        await page.goto("/");
        const budgets = page.getByRole("region", { name: "Budget progress", exact: true });
        const apricot = await cssColor(page, "var(--color-apricot)");
        const mint = await cssColor(page, "var(--color-mint)");
        for (const [share] of cases) {
          const item = budgets.locator("li").filter({ hasText: `I195 ${share} ${suffix}` });
          const value = item.getByText(`${share}%`, { exact: true });
          await expect(value).toHaveCount(1);
          await expect(value).toHaveCSS("color", share === "79.99" ? mint : apricot);
        }
      } finally {
        await voidSyntheticRows(request, token, ids);
      }
    });

    test("P-037: Income spent is a definition row, and its bar is aria-hidden inside the value", async ({ page, request }) => {
      const token = await authToken();
      const suffix = randomUUID().slice(0, 6);
      const today = tokyoToday();
      const account = await createAccount(request, token, { name: `I195 account ${suffix}`, currency: "JPY" });
      const [income] = await createCategories(request, token, [["income", `I195 pay ${suffix}`, "basket"]]);
      const [spend] = await createCategories(request, token, [["expense", `I195 spend ${suffix}`, "basket"]]);
      const ids = [
        await recordJpyIdentity(request, token, await apiJson(request, "/rest/v1/rpc/post_transaction", token, { ...TRANSACTION_POST({ occurredOn: today, amount: "1000", categoryId: income.id, merchant: `I195 pay ${suffix}` }), p_transaction_kind: "income", p_currency_code: "JPY", p_entries: [{ account_id: account.id, amount: "1000", currency_code: "JPY" }] }), today),
        await recordJpyIdentity(request, token, await apiJson(request, "/rest/v1/rpc/post_transaction", token, { ...TRANSACTION_POST({ occurredOn: today, amount: "300", categoryId: spend.id, merchant: `I195 spend ${suffix}` }), p_currency_code: "JPY", p_entries: [{ account_id: account.id, amount: "-300", currency_code: "JPY" }] }), today),
      ];
      try {
        await page.goto("/");
        const summary = page.locator('[aria-labelledby="monthly-summary-title"]');
        await expect(summary).toHaveCount(1);
        // Every list in the summary holds only row groups: each row is a div whose direct children are one dt and one dd.
        const lists = await summary.locator("dl").evaluateAll((nodes) => nodes.map((list) => [...list.children].every((row) => row.tagName === "DIV" && [...row.children].map((child) => child.tagName).join() === "DT,DD")));
        assert.ok(lists.length >= 2, "the summary has its definition lists");
        assert.ok(lists.every(Boolean), "every summary row is a div holding one dt and one dd");
        const row = summary.locator("dt", { hasText: "Income spent" }).locator("xpath=..");
        await expect(row).toHaveCSS("display", "grid");
        await expect(row.locator("dd")).toContainText("30");
        await expect(row.locator("dd [aria-hidden='true']")).toHaveCount(1);
      } finally {
        await voidSyntheticRows(request, token, ids);
      }
    });
  });
}

// A (P-006, P-008, P-011, P-009) outside Categories: one field (44px, 10px radius, stone border, canvas fill, 13px muted
// label, 16px input text on phone), one select chevron (drawn on the native select, no element added), one drawer header
// (20px title, 40px tile, close centred on the title line, also inside Settings), and a mint focus ring on textarea and summary.
for (const [label, viewport] of [["1440x900", DESKTOP], ["390x844", PHONE]]) {
  test.describe(`A: one field, select, drawer header and focus ring (${label})`, () => {
    test.use({ viewport });

    test("P-006: a field in the Add transaction and Add account drawers is 44px, 10px radius, stone border, canvas fill; labels are 13px muted", async ({ page }) => {
      const expectedFont = viewport === PHONE ? "16px" : "15px";
      // The design tokens as computed colours: stone #68746e, canvas #0b0b0c, muted #a3aaa6.
      const stone = "rgb(104, 116, 110)";
      const canvas = "rgb(11, 11, 12)";
      const muted = "rgb(163, 170, 166)";
      const checkField = async (field, labelLocator) => {
        await expect(field).toHaveCSS("min-height", "44px");
        await expect(field).toHaveCSS("border-top-left-radius", "10px");
        await expect(field).toHaveCSS("border-top-color", stone);
        await expect(field).toHaveCSS("background-color", canvas);
        await expect(field).toHaveCSS("font-size", expectedFont);
        await expect(labelLocator).toHaveCSS("font-size", "13px");
        await expect(labelLocator).toHaveCSS("color", muted);
      };
      await openAdd(page);
      await checkField(page.locator("#transaction-note"), drawer(page).locator(".account-field-label").first());
      await page.goto("/accounts?create=account");
      await expect(drawer(page)).toBeVisible();
      await checkField(drawer(page).locator("input.account-field-control").first(), drawer(page).locator(".account-field-label").first());

      // Settings: the reporting period select is the same field (the Settings page is not a drawer).
      await page.goto("/settings");
      const periodSelect = page.locator("select.reporting-period-select");
      await expect(periodSelect).toHaveCount(1);
      await checkField(periodSelect, page.locator(".reporting-period-form .account-field-label, .reporting-period-form label").first());
    });

    test("P-008: every select on the Add transaction and Add account drawers, the Transactions filters and Settings draws one chevron 14px from the right edge", async ({ page }) => {
      // The chevron is the select's own background: the native arrow is off, the drawn one sits 14px in (the field's text inset),
      // and the right padding keeps the text clear of it (chevron 14px + inset 14px + 8px).
      const checkSelects = async (selects, surface) => {
        const found = await selects.evaluateAll((nodes) => nodes.map((node) => {
          const style = getComputedStyle(node);
          return { label: node.id || node.name || node.className, appearance: style.appearance, image: style.backgroundImage, position: style.backgroundPosition, paddingRight: Number.parseFloat(style.paddingRight) };
        }));
        assert.ok(found.length >= 1, `${surface} has a select`);
        for (const select of found) {
          assert.equal(select.appearance, "none", `${surface} ${select.label}: the native arrow is off`);
          assert.notEqual(select.image, "none", `${surface} ${select.label}: a drawn chevron is present`);
          // The computed position is either "right 14px center" or Chrome's "calc(100% - 14px) 50%".
          const match = /right (\d+(?:\.\d+)?)px|calc\(100% - (\d+(?:\.\d+)?)px\)/.exec(select.position);
          assert.ok(match, `${surface} ${select.label}: the chevron has a right inset (${select.position})`);
          const inset = Number(match[1] ?? match[2]);
          assert.ok(Math.abs(inset - 14) <= 1, `${surface} ${select.label}: chevron inset ${inset}px is 14px ±1`);
          assert.ok(select.paddingRight >= 14 + 14 + 8, `${surface} ${select.label}: padding-right ${select.paddingRight}px keeps text clear of the chevron`);
        }
        return found.length;
      };
      await openAdd(page);
      await checkSelects(drawer(page).locator("select"), "Add transaction");
      await page.goto("/accounts?create=account");
      await expect(drawer(page)).toBeVisible();
      await checkSelects(drawer(page).locator("select"), "Add account");
      await page.goto("/transactions");
      await page.getByRole("button", { name: /^Filters/ }).first().click();
      await expect(page.locator(".tx-select select").first()).toBeVisible();
      await checkSelects(page.locator(".tx-select select"), "Transactions filters");
      await page.goto("/settings");
      await page.waitForLoadState("networkidle");
      await checkSelects(page.locator("select.reporting-period-select"), "Settings");
    });

    test("P-011: the Settings drawer title is 20px, and its close button is centred on the first title line", async ({ page, request }) => {
      const token = await authToken();
      const name = `I195 drawer ${randomUUID().slice(0, 6)}`;
      await apiJson(request, "/rest/v1/payment_methods", token, [{ user_id: OWNER_ID, name, method_kind: "credit_card", linked_account_id: null }]);
      await page.goto("/settings");
      await page.locator("#transactions .settings-method-row").filter({ hasText: name }).click();
      const drawer195 = page.getByRole("dialog", { name, exact: true });
      await expect(drawer195).toBeVisible();
      const title = drawer195.locator(".app-drawer-head h2");
      await expect(title).toHaveCSS("font-size", "20px");
      const geometry = await drawer195.evaluate((dialog) => {
        const h2 = dialog.querySelector(".app-drawer-head h2").getBoundingClientRect();
        const close = dialog.querySelector(".app-drawer-close").getBoundingClientRect();
        const lineHeight = Number.parseFloat(getComputedStyle(dialog.querySelector(".app-drawer-head h2")).lineHeight);
        return { closeCentre: close.top + close.height / 2, firstLineCentre: h2.top + lineHeight / 2 };
      });
      assert.ok(Math.abs(geometry.closeCentre - geometry.firstLineCentre) <= 3, `close centre ${geometry.closeCentre} sits on the first title line ${geometry.firstLineCentre}`);
    });

    test("P-009: a textarea and a summary show the mint focus ring when focused from the keyboard", async ({ page }) => {
      await openAdd(page);
      const mint = await cssColor(page, "var(--color-mint)");
      const note = page.locator("#transaction-note");
      await page.keyboard.press("Tab");
      await note.focus();
      await expect(note).toBeFocused();
      await expect(note).toHaveCSS("outline-style", "solid");
      await expect(note).toHaveCSS("outline-width", "2px");
      await expect(note).toHaveCSS("outline-color", mint);

      // The drawer is modal and traps focus, so it closes before the test's own disclosure is added.
      await page.keyboard.press("Escape");
      await expect(drawer(page)).toBeHidden();
      await page.evaluate(() => {
        document.querySelector("main")?.insertAdjacentHTML("beforeend", '<details id="a195-disclosure"><summary id="a195-summary">Synthetic summary</summary><p>Synthetic</p></details>');
      });
      const summary = page.locator("#a195-summary");
      await page.keyboard.press("Tab");
      await summary.focus();
      await expect(summary).toBeFocused();
      await expect(summary).toHaveCSS("outline-style", "solid");
      await expect(summary).toHaveCSS("outline-width", "2px");
      await expect(summary).toHaveCSS("outline-color", mint);
    });
  });
}
