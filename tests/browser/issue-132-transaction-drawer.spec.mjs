// #132: transaction details live in one drawer over the list (a right drawer on desktop, a bottom sheet on phone).
// The owner's synthetic fixture covers every drawer state in the approved mockup. Nothing here is real financial data.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { AUTH_STATE_PATH } from "./constants.mjs";

const SUPABASE_URL = process.env.LOCAL_SUPABASE_URL ?? "";
const PUBLISHABLE_KEY = process.env.LOCAL_SUPABASE_PUBLISHABLE_KEY ?? "";
const OWNER_ID = process.env.FAYLO_BROWSER_TEST_OWNER_ID ?? "";
const SHOTS = path.join(os.homedir(), ".cache", "faylo-redesign-notes", "132-shots");
const DESKTOP = { width: 1440, height: 900 };
const TABLET = { width: 768, height: 1024 };
const PHONE = { width: 390, height: 844 };
const PROVIDERS = ["ECB", "BOJ"];

// Shared state written by the fixture test (serial mode): transaction ids by scenario.
const state = {};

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

function postExpense(request, token, { categoryId, paymentMethodId, accountId, currency, amount, occurredOn, merchant, note = null }) {
  return apiJson(request, "/rest/v1/rpc/post_transaction", token, {
    p_idempotency_key: randomUUID(),
    p_transaction_kind: "expense",
    p_occurred_on: occurredOn,
    p_amount: amount,
    p_currency_code: currency,
    p_category_id: categoryId,
    p_payment_method_id: paymentMethodId,
    p_entries: [{ account_id: accountId, amount: `-${amount}`, currency_code: currency }],
    p_source: "manual",
    p_merchant: merchant,
    p_note: note,
    p_adjustment_reason: null,
    p_occurred_at: null,
  });
}

// Records a rate snapshot for one transaction (a resolved, unresolved or unavailable state) through the RPC.
function recordSnapshot(request, token, transactionId, snapshot) {
  return apiJson(request, "/rest/v1/rpc/record_transaction_reporting_fx_snapshot", token, {
    p_transaction_id: transactionId,
    p_idempotency_key: randomUUID(),
    p_status: snapshot.status,
    p_rate_to_jpy: snapshot.rate ?? null,
    p_source_kind: snapshot.sourceKind ?? "unresolved",
    p_provider_code: "frankfurter",
    p_rate_effective_on: snapshot.effectiveOn ?? null,
    p_fetched_at: snapshot.fetchedAt ?? new Date().toISOString(),
    p_provider_metadata: { providers: PROVIDERS },
    // A resolved Frankfurter snapshot carries no resolution reason (the database refuses one).
    p_resolution_reason: snapshot.status === "resolved" ? null : snapshot.reason ?? "Synthetic issue 132 fixture; no live provider is used.",
    p_cache_rates: snapshot.cacheRows ?? [],
    p_cache_requested_from: snapshot.cacheRows ? shiftDate(snapshot.occurredOn, -7) : null,
    p_cache_requested_through: snapshot.cacheRows ? snapshot.occurredOn : null,
  });
}

// Seeds the owner's rate cache for one currency: the suggestion for a posted event then comes from the cache, not the provider.
async function seedRateCache(request, token, { categoryId, accountId, paymentMethodId, currency, occurredOn, rows }) {
  const seedId = await postExpense(request, token, { categoryId, accountId, paymentMethodId, currency, amount: "1.00", occurredOn, merchant: `Issue 132 cache seed ${currency}` });
  const latest = rows.at(-1);
  await recordSnapshot(request, token, seedId, {
    status: "resolved",
    rate: latest.rate,
    sourceKind: "frankfurter_blended",
    effectiveOn: latest.effectiveOn,
    fetchedAt: "2026-12-19T00:41:00.000Z",
    occurredOn,
    cacheRows: rows.map((row) => ({ effective_on: row.effectiveOn, rate: row.rate, providers: PROVIDERS })),
  });
}

function snapshotsOf(request, token, transactionId) {
  const query = new URLSearchParams({
    select: "id,revision,status,source_kind,rate_to_jpy::text,rate_effective_on,converted_amount_jpy::text",
    transaction_id: `eq.${transactionId}`,
    order: "revision.asc",
  });
  return apiJson(request, `/rest/v1/transaction_reporting_fx_snapshots?${query.toString()}`, token);
}

async function clickHydrated(locator) {
  await locator.evaluate(async (element) => {
    for (let attempt = 0; attempt < 200; attempt += 1) {
      if (Object.keys(element).some((key) => key.startsWith("__reactProps"))) return;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error("the control did not hydrate");
  });
  await locator.click();
}

async function phoneContext(page) {
  return page.context().browser().newContext({
    viewport: PHONE,
    deviceScaleFactor: 1,
    isMobile: true,
    hasTouch: true,
    storageState: path.resolve(process.cwd(), AUTH_STATE_PATH),
  });
}

// Hides the Next.js dev indicator and blurs the focused control, so a capture shows no focus ring.
async function capture(page, name, viewport) {
  await mkdir(SHOTS, { recursive: true });
  await page.addStyleTag({ content: "nextjs-portal{display:none !important}" });
  await page.waitForTimeout(250);
  await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); });
  await page.screenshot({ path: path.join(SHOTS, `${name}-${viewport.width}x${viewport.height}.png`) });
}

// The drawer must be the only dialog open, and it must be a modal dialog (focus trap and inert page from the browser).
function drawer(page) {
  return page.getByRole("dialog");
}

// WCAG contrast for every visible text run inside the open drawer. Backgrounds are read from the nearest opaque ancestor.
// Computed layout facts for the drawer: text under 12px, and the fact group's dividers (#132 mockup rules).
async function drawerLayout(dialog) {
  return dialog.evaluate((root) => {
    const small = [];
    for (const el of root.querySelectorAll("*")) {
      const hasText = [...el.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim() !== "");
      if (!hasText || el.getClientRects().length === 0) continue;
      const size = parseFloat(getComputedStyle(el).fontSize);
      if (size < 12) small.push(`${el.tagName.toLowerCase()} ${size}px "${el.textContent.trim().slice(0, 40)}"`);
    }
    const facts = root.querySelector(".transaction-inspector-facts");
    const rowBorders = [...root.querySelectorAll(".transaction-inspector-facts > div")].map((row) => getComputedStyle(row).borderBottomWidth);
    return { small, factsBorderTop: facts ? getComputedStyle(facts).borderTopWidth : null, rowBorders };
  });
}

async function drawerContrastFailures(page) {
  return page.evaluate(() => {
    const parse = (value) => {
      const match = value.match(/rgba?\(([^)]+)\)/);
      if (!match) return null;
      const parts = match[1].split(/[ ,/]+/).filter(Boolean).map(Number);
      return { r: parts[0], g: parts[1], b: parts[2], a: parts.length > 3 ? parts[3] : 1 };
    };
    const luminance = ({ r, g, b }) => {
      const channel = (value) => {
        const c = value / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
    };
    const backgroundOf = (element) => {
      for (let node = element; node; node = node.parentElement) {
        const color = parse(getComputedStyle(node).backgroundColor);
        if (color && color.a > 0.99) return color;
      }
      return { r: 255, g: 255, b: 255, a: 1 };
    };
    const dialog = document.querySelector("dialog[open]");
    if (!dialog) return ["no open dialog"];
    const failures = [];
    const walker = document.createTreeWalker(dialog, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.textContent || node.textContent.trim().length === 0) continue;
      const element = node.parentElement;
      if (!element || element.closest(":disabled") || element.closest("[aria-hidden='true']")) continue;
      const style = getComputedStyle(element);
      const foreground = parse(style.color);
      if (!foreground || style.visibility === "hidden" || style.display === "none") continue;
      const background = backgroundOf(element);
      const lighter = Math.max(luminance(foreground), luminance(background));
      const darker = Math.min(luminance(foreground), luminance(background));
      const ratio = (lighter + 0.05) / (darker + 0.05);
      if (ratio < 4.5) failures.push(`${ratio.toFixed(2)}:${node.textContent.trim().slice(0, 40)}`);
    }
    return failures;
  });
}

test.describe.configure({ mode: "serial" });

test("the synthetic drawer fixture is created through the API", async ({ request }) => {
  assert.ok(new URL(SUPABASE_URL).hostname === "127.0.0.1" || new URL(SUPABASE_URL).hostname === "localhost", "browser fixtures must use local Supabase only");
  assert.ok(PUBLISHABLE_KEY.length > 0, "local Supabase publishable key is required");
  const token = await authToken();
  const today = tokyoToday();
  const suffix = randomUUID().slice(0, 8);

  const [main] = await apiJson(request, "/rest/v1/accounts", token, [{
    user_id: OWNER_ID, name: `Synthetic 132 Main ${suffix}`, account_kind: "bank", currency_code: "JPY", opening_balance: "500000", opening_as_of: shiftDate(today, -90),
  }]);
  const [usd] = await apiJson(request, "/rest/v1/accounts", token, [{
    user_id: OWNER_ID, name: `Synthetic 132 USD ${suffix}`, account_kind: "bank", currency_code: "USD", opening_balance: "1000", opening_as_of: shiftDate(today, -90),
  }]);
  const [debit] = await apiJson(request, "/rest/v1/payment_methods", token, [
    { user_id: OWNER_ID, name: "Synthetic 132 debit", method_kind: "debit_card", linked_account_id: main.id },
  ]);
  const [usdDebit] = await apiJson(request, "/rest/v1/payment_methods", token, [
    { user_id: OWNER_ID, name: "Synthetic 132 USD debit", method_kind: "debit_card", linked_account_id: usd.id },
  ]);
  const [vnd] = await apiJson(request, "/rest/v1/accounts", token, [{
    user_id: OWNER_ID, name: `Synthetic 132 VND ${suffix}`, account_kind: "bank", currency_code: "VND", opening_balance: "0", opening_as_of: shiftDate(today, -90),
  }]);
  const [eur] = await apiJson(request, "/rest/v1/accounts", token, [{
    user_id: OWNER_ID, name: `Synthetic 132 EUR ${suffix}`, account_kind: "bank", currency_code: "EUR", opening_balance: "0", opening_as_of: shiftDate(today, -90),
  }]);
  const [vndDebit] = await apiJson(request, "/rest/v1/payment_methods", token, [
    { user_id: OWNER_ID, name: "Synthetic 132 VND debit", method_kind: "debit_card", linked_account_id: vnd.id },
  ]);
  const [eurDebit] = await apiJson(request, "/rest/v1/payment_methods", token, [
    { user_id: OWNER_ID, name: "Synthetic 132 EUR debit", method_kind: "debit_card", linked_account_id: eur.id },
  ]);
  const [card] = await apiJson(request, "/rest/v1/payment_methods", token, [
    { user_id: OWNER_ID, name: "Synthetic 132 card", method_kind: "credit_card", linked_account_id: null },
  ]);
  const categories = await apiJson(request, "/rest/v1/categories", token, [
    { user_id: OWNER_ID, kind: "expense", name: `Groceries ${suffix}`, icon: "basket" },
    { user_id: OWNER_ID, kind: "expense", name: `Subscriptions ${suffix}`, icon: "card" },
    { user_id: OWNER_ID, kind: "expense", name: `Family ${suffix}`, icon: "heart" },
    { user_id: OWNER_ID, kind: "expense", name: `Health ${suffix}`, icon: "pulse" },
  ]);
  const cat = (prefix) => categories.find((row) => row.name.startsWith(prefix)).id;
  const groceries = cat("Groceries");
  const subscriptions = cat("Subscriptions");
  const family = cat("Family");
  const health = cat("Health");

  const yesterday = shiftDate(today, -1);
  const dayBefore = shiftDate(today, -2);
  const threeDaysAgo = shiftDate(today, -3);
  const ref = { categoryId: groceries, accountId: main.id, paymentMethodId: debit.id };

  // The supermarket trip: a posted JPY expense with a note, the plain case with Void and Correct.
  state.supermarket = await postExpense(request, token, { ...ref, currency: "JPY", amount: "4403", occurredOn: yesterday, merchant: "Supermarket", note: "Weekly shop" });
  // Foreign currency with no rate stored: the suggestion comes from the seeded cache (drawer-missing-rate). Use this rate
  // saves it, so the other suggestion states use their own events.
  state.software = await postExpense(request, token, { categoryId: subscriptions, accountId: usd.id, paymentMethodId: usdDebit.id, currency: "USD", amount: "48.00", occurredOn: dayBefore, merchant: "Software subscription" });
  state.suggest = await postExpense(request, token, { categoryId: subscriptions, accountId: usd.id, paymentMethodId: usdDebit.id, currency: "USD", amount: "48.00", occurredOn: dayBefore, merchant: "Streaming subscription" });
  // A foreign currency with no cache: the lookup fails without a request, so the failed state shows (drawer-suggest-failed).
  state.failed = await postExpense(request, token, { categoryId: subscriptions, accountId: eur.id, paymentMethodId: eurDebit.id, currency: "EUR", amount: "12.50", occurredOn: dayBefore, merchant: "Lookup failure" });
  // A stored resolved rate (drawer-foreign).
  state.hanoi = await postExpense(request, token, { categoryId: family, accountId: vnd.id, paymentMethodId: vndDebit.id, currency: "VND", amount: "200800", occurredOn: threeDaysAgo, merchant: "Hanoi street food", note: "Dinner with the family" });
  await recordSnapshot(request, token, state.hanoi, {
    status: "resolved", rate: "0.0062", sourceKind: "frankfurter_blended", effectiveOn: shiftDate(threeDaysAgo, -2), occurredOn: threeDaysAgo,
    cacheRows: [{ effective_on: shiftDate(threeDaysAgo, -2), rate: "0.0062", providers: PROVIDERS }],
  });
  // A stored unavailable conversion (drawer-unavailable): shown as it is, no lookup on open.
  state.unavailable = await postExpense(request, token, { categoryId: family, accountId: vnd.id, paymentMethodId: vndDebit.id, currency: "VND", amount: "35000", occurredOn: threeDaysAgo, merchant: "Stored unavailable" });
  await recordSnapshot(request, token, state.unavailable, { status: "unavailable", sourceKind: "unresolved", reason: "Synthetic issue 132 unavailable fixture." });
  // A future-dated foreign event (drawer-pending): no lookup until its economic date.
  state.pending = await postExpense(request, token, { categoryId: subscriptions, accountId: usd.id, paymentMethodId: usdDebit.id, currency: "USD", amount: "9.99", occurredOn: shiftDate(today, 3), merchant: "Future subscription" });
  // A transfer between two accounts (drawer-transfer): the sent and received amounts stay exact.
  state.transfer = (await apiJson(request, "/rest/v1/rpc/post_transaction", token, {
    p_idempotency_key: randomUUID(),
    p_transaction_kind: "transfer",
    p_occurred_on: dayBefore,
    p_amount: null,
    p_currency_code: null,
    p_category_id: null,
    p_payment_method_id: null,
    p_entries: [
      { account_id: main.id, amount: "-10000", currency_code: "JPY" },
      { account_id: usd.id, amount: "66.40", currency_code: "USD" },
    ],
    p_source: "manual",
    p_merchant: null,
    p_note: "Synthetic issue 132 transfer",
    p_adjustment_reason: null,
    p_occurred_at: null,
  }));
  // A card settlement (drawer-settlement): one debit from the paying account, excluded from spending.
  state.settlement = await apiJson(request, "/rest/v1/rpc/post_transaction", token, {
    p_idempotency_key: randomUUID(),
    p_transaction_kind: "card_settlement",
    p_occurred_on: yesterday,
    p_amount: "25000",
    p_currency_code: "JPY",
    p_category_id: null,
    p_payment_method_id: card.id,
    p_entries: [{ account_id: main.id, amount: "-25000", currency_code: "JPY" }],
    p_source: "manual",
    p_merchant: null,
    p_note: "Synthetic October card payment",
    p_adjustment_reason: null,
    p_occurred_at: null,
  });
  // A corrected expense (drawer-voided): the original is voided, the replacement is the active transaction.
  state.original = await postExpense(request, token, { ...ref, currency: "JPY", amount: "2980", occurredOn: dayBefore, merchant: "Pharmacy" });
  state.replacement = await apiJson(request, "/rest/v1/rpc/correct_transaction", token, {
    p_transaction_id: state.original,
    p_idempotency_key: randomUUID(),
    p_transaction_kind: "expense",
    p_occurred_on: dayBefore,
    p_amount: "2890",
    p_currency_code: "JPY",
    p_category_id: health,
    p_payment_method_id: debit.id,
    p_entries: [{ account_id: main.id, amount: "-2890", currency_code: "JPY" }],
    p_reason: "Entered the wrong amount",
    p_merchant: "Pharmacy",
    p_note: null,
    p_occurred_at: null,
  });
  // A voided transaction with its reason (the voiding audit).
  state.voided = await postExpense(request, token, { categoryId: groceries, accountId: main.id, paymentMethodId: debit.id, currency: "JPY", amount: "700", occurredOn: yesterday, merchant: "Voided lunch" });
  await apiJson(request, "/rest/v1/rpc/void_transaction", token, { p_transaction_id: state.voided, p_reason: "Duplicate entry" });

  // Rate cache for USD (the suggestion for the software event) and none for EUR (the failed state).
  await seedRateCache(request, token, {
    categoryId: subscriptions, accountId: usd.id, paymentMethodId: usdDebit.id, currency: "USD", occurredOn: dayBefore,
    rows: [{ effectiveOn: shiftDate(dayBefore, -2), rate: "150.80" }, { effectiveOn: shiftDate(dayBefore, -1), rate: "151.42" }],
  });

  // Enough rows on one page to show the pager (ten per page) and a second page for the scroll test.
  for (let index = 0; index < 14; index += 1) {
    await postExpense(request, token, { ...ref, currency: "JPY", amount: String(100 + index), occurredOn: shiftDate(today, -4), merchant: `Konbini ${String(index + 1).padStart(2, "0")}` });
  }
  state.today = today;
  assert.ok(state.supermarket && state.software && state.hanoi && state.transfer && state.settlement && state.replacement);
});

test("opening each kind of transaction shows its details in the drawer and writes no reporting conversion", async ({ page, request }) => {
  const token = await authToken();
  const before = {
    software: await snapshotsOf(request, token, state.software),
    failed: await snapshotsOf(request, token, state.failed),
    unavailable: await snapshotsOf(request, token, state.unavailable),
    hanoi: await snapshotsOf(request, token, state.hanoi),
    pending: await snapshotsOf(request, token, state.pending),
  };
  await page.setViewportSize(DESKTOP);
  await page.goto("/transactions");

  for (const [id, title, kicker] of [
    [state.supermarket, "Supermarket", "Expense"],
    [state.transfer, null, "Own-account transfer"],
    [state.settlement, null, "Card settlement"],
    [state.voided, "Voided lunch", "Expense"],
    [state.replacement, "Pharmacy", "Expense"],
  ]) {
    await page.goto(`/transactions?selected=${id}`);
    const dialog = drawer(page);
    await expect(dialog).toBeVisible();
    const heading = dialog.getByRole("heading", { level: 2 });
    if (title) await expect(heading).toHaveText(title);
    else await expect(heading).toBeVisible();
    await expect(dialog.locator(".app-drawer-sub")).toContainText(kicker);
  }

  // Every kind of detail (#132): amount and status, facts, note, settlement and transfer notes, correction and voiding audit.
  await page.goto(`/transactions?selected=${state.supermarket}`);
  let dialog = drawer(page);
  await expect(dialog.getByText("Original currency amount", { exact: true })).toBeVisible();
  await expect(dialog.getByText("−¥4,403", { exact: true })).toBeVisible();
  await expect(dialog.getByText("Posted", { exact: true })).toBeVisible();
  await expect(dialog.getByText("Weekly shop", { exact: true })).toBeVisible();
  await expect(dialog.getByText("Economic date", { exact: true })).toBeVisible();
  await expect(dialog.locator("summary", { hasText: "Void transaction" })).toBeVisible();
  await expect(dialog.getByRole("link", { name: "Correct transaction" })).toBeVisible();

  await page.goto(`/transactions?selected=${state.transfer}`);
  dialog = drawer(page);
  await expect(dialog.getByText("Actual account movements", { exact: true })).toBeVisible();
  await expect(dialog.getByText("Excluded from income and spending.", { exact: true })).toBeVisible();

  await page.goto(`/transactions?selected=${state.settlement}`);
  dialog = drawer(page);
  await expect(dialog.getByText("One debit in the selected account currency; excluded from spending.", { exact: true })).toBeVisible();

  await page.goto(`/transactions?selected=${state.replacement}`);
  dialog = drawer(page);
  await expect(dialog.getByRole("heading", { name: "Correction audit" })).toBeVisible();
  await expect(dialog.getByText("Reason: Entered the wrong amount", { exact: true })).toBeVisible();
  await expect(dialog.getByRole("link", { name: "View original transaction" })).toBeVisible();

  await page.goto(`/transactions?selected=${state.voided}`);
  dialog = drawer(page);
  await expect(dialog.getByRole("heading", { name: "Voiding audit" })).toBeVisible();
  await expect(dialog.getByText("Duplicate entry", { exact: true })).toBeVisible();
  await expect(dialog.locator("summary", { hasText: "Void transaction" })).toHaveCount(0);

  await page.goto(`/transactions?selected=${state.pending}`);
  dialog = drawer(page);
  await expect(dialog.getByText("Rate pending · future-effective", { exact: true })).toBeVisible();
  await expect(dialog.getByText("This foreign-currency transaction is future-effective.", { exact: false })).toBeVisible();

  // Opening the drawer over each conversion state writes nothing (the stored rules of #94, unchanged by the drawer).
  for (const key of Object.keys(before)) {
    assert.deepEqual(await snapshotsOf(request, token, state[key]), before[key], `opening the ${key} event must not write a revision`);
  }
});

test("Use this rate saves the shown rate and rate date in one click, with the drawer's notice and no console errors", async ({ page, request }) => {
  const token = await authToken();
  const consoleMessages = [];
  page.on("console", (message) => {
    if (message.type() === "error" || message.type() === "warning") consoleMessages.push(`${message.type()}: ${message.text()}`);
  });
  page.on("pageerror", (error) => consoleMessages.push(`pageerror: ${error.message}`));

  await page.setViewportSize(DESKTOP);
  await page.goto(`/transactions?selected=${state.software}`);
  const dialog = drawer(page);
  const panel = dialog.getByRole("region", { name: "Reporting conversion" });
  await expect(panel.locator(".reporting-conversion-kicker")).toHaveText("Suggested · not saved");
  await expect(panel.locator(".reporting-conversion-amount")).toHaveText("¥7,268");
  await expect(panel.locator(".reporting-conversion-line")).toContainText("1 USD = 151.42 JPY");
  assert.deepEqual(await snapshotsOf(request, token, state.software), [], "the suggestion is shown and nothing is saved");

  await clickHydrated(panel.getByRole("button", { name: "Use this rate", exact: true }));
  await expect(page).toHaveURL(/fx=suggested/);
  await expect(page.getByRole("status")).toContainText("Suggested rate saved as an automatic Frankfurter reporting rate.");
  const saved = await snapshotsOf(request, token, state.software);
  assert.equal(saved.length, 1, "Use this rate writes exactly one revision");
  assert.equal(saved[0].rate_to_jpy, "151.42");
  assert.equal(saved[0].converted_amount_jpy, "7268");
  assert.deepEqual(consoleMessages, [], "no console warnings or errors while the drawer opens and saves");
});

test("Enter my own rejects an invalid rate with a message, and Cancel returns to the suggestion", async ({ page, request }) => {
  const token = await authToken();
  await page.setViewportSize(DESKTOP);
  await page.goto(`/transactions?selected=${state.suggest}`);
  const panel = drawer(page).getByRole("region", { name: "Reporting conversion" });
  await clickHydrated(panel.getByRole("button", { name: "Enter my own", exact: true }));
  await panel.getByLabel(/Rate · JPY per/).fill("abc");
  await panel.getByLabel("Rate effective date").fill(shiftDate(state.today, -3));
  await panel.getByLabel("Explanation · required").fill("Synthetic issue 132 override");
  await panel.getByRole("button", { name: "Save rate", exact: true }).click();
  await expect(panel.getByText("Enter a positive decimal rate, for example 150.25.", { exact: true })).toBeVisible();
  assert.deepEqual(await snapshotsOf(request, token, state.suggest), [], "an invalid rate saves nothing");

  await panel.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(panel.locator(".reporting-conversion-kicker")).toHaveText("Suggested · not saved");
});

test("the rate-changed notice is a warning status, and it saves nothing", async ({ page, request }) => {
  const token = await authToken();
  await page.setViewportSize(DESKTOP);
  await page.goto(`/transactions?selected=${state.suggest}&fx=changed`);
  const status = page.getByRole("status");
  await expect(status).toContainText("Frankfurter's rate changed before you confirmed, so nothing was saved.");
  await expect(page.locator(".transaction-inspector-scroll > .cat-notice")).toHaveClass("cat-notice is-warning");
  assert.deepEqual(await snapshotsOf(request, token, state.suggest), [], "a changed rate saves nothing");
});

test("the drawer has no text under 12px, the fact rows have no inner dividers, and the override form is one column with Cancel left and Save right", async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await page.goto(`/transactions?selected=${state.suggest}`);
  const dialog = drawer(page);
  const audit = await drawerLayout(dialog);
  assert.deepEqual(audit.small, [], "no drawer text is under 12px");
  assert.equal(audit.factsBorderTop, "0px", "the fact group has no top divider");
  assert.ok(audit.rowBorders.length >= 3 && audit.rowBorders.every((width) => width === "0px"), `fact rows have no inner dividers: ${JSON.stringify(audit.rowBorders)}`);

  // Each fact label stays on one line; the value wraps instead. Checked at 440px (desktop drawer) and 390px (phone sheet).
  const labelHeights = await dialog.locator(".transaction-inspector-facts dt").evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect().height));
  assert.ok(labelHeights.every((height) => height < 22), `fact labels are one line: ${JSON.stringify(labelHeights)}`);

  // Override form: open it, then check order, width and the action row.
  const panel = dialog.getByRole("region", { name: "Reporting conversion" });
  await clickHydrated(panel.getByRole("button", { name: "Enter my own", exact: true }));
  const rate = panel.getByLabel(/Rate · JPY per/);
  const date = panel.getByLabel("Rate effective date");
  const note = panel.getByLabel("Explanation · required");
  const cancel = panel.getByRole("button", { name: "Cancel", exact: true });
  const save = panel.getByRole("button", { name: "Save rate", exact: true });
  const boxes = async () => ({
    rate: await rate.boundingBox(), date: await date.boundingBox(), note: await note.boundingBox(),
    cancel: await cancel.boundingBox(), save: await save.boundingBox(),
  });
  for (const [label, viewport] of [["desktop", DESKTOP], ["phone", PHONE]]) {
    await page.setViewportSize(viewport);
    // Wait for the sheet to settle: a resize can restart its 180ms slide-in, which moves every box at once.
    let previous = null;
    await expect.poll(async () => {
      const now = JSON.stringify(await boxes());
      const settled = now === previous;
      previous = now;
      return settled;
    }, { timeout: 5_000 }).toBe(true);
    const b = await boxes();
    assert.ok(b.rate.y < b.date.y && b.date.y < b.note.y, `${label}: rate, date and explanation stack in that order`);
    assert.ok(Math.abs(b.rate.x - b.date.x) <= 1 && Math.abs(b.date.x - b.note.x) <= 1, `${label}: the fields share one left edge`);
    assert.ok(Math.abs(b.rate.width - b.note.width) <= 1 && Math.abs(b.date.width - b.note.width) <= 1, `${label}: the fields share one width`);
    assert.ok(b.rate.height >= 44 && b.date.height >= 44, `${label}: inputs are at least 44px tall`);
    assert.ok(b.cancel.x < b.save.x, `${label}: Cancel sits left of Save rate`);
    assert.ok(Math.abs(b.cancel.y - b.save.y) <= 4, `${label}: Cancel and Save rate share a row: cancel ${JSON.stringify(b.cancel)} save ${JSON.stringify(b.save)} note ${JSON.stringify(b.note)}`);
    assert.ok(b.save.x + b.save.width <= b.note.x + b.note.width + 1, `${label}: Save rate stays inside the form width`);
  }
  await cancel.click();
});

test("Escape closes the drawer, and focus goes back to the row that opened it (desktop)", async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await page.goto("/transactions");
  const row = page.locator(`[data-master-item-id="${state.supermarket}"]`);
  await expect(row).toBeVisible();
  await clickHydrated(row);
  const dialog = drawer(page);
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("heading", { level: 2 })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(page).not.toHaveURL(/selected=/);
  await expect(row).toBeFocused();
});

test("the close control is a 44px target with a visible focus ring, and the drawer is a modal dialog", async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await page.goto(`/transactions?selected=${state.supermarket}`);
  const dialog = drawer(page);
  await expect(dialog).toBeVisible();
  const isModal = await page.evaluate(() => document.querySelector("dialog")?.matches(":modal") ?? false);
  assert.equal(isModal, true, "the drawer opens as a modal dialog");
  const close = dialog.getByRole("button", { name: "Close", exact: true });
  const box = await close.boundingBox();
  assert.ok(box && box.width >= 44 && box.height >= 44, `close target ${JSON.stringify(box)} must be at least 44px`);
  await expect(dialog.getByRole("heading", { level: 2 })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(close).toBeFocused();
  const focus = await close.evaluate((element) => ({ visible: element.matches(":focus-visible"), outline: getComputedStyle(element).outlineStyle }));
  assert.equal(focus.visible, true, "keyboard focus on the close control is focus-visible");
  assert.notEqual(focus.outline, "none", "the close control shows a focus outline when focused");
});

test("the drawer's text meets 4.5:1 contrast on desktop and on the phone sheet", async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await page.goto(`/transactions?selected=${state.hanoi}`);
  await expect(drawer(page)).toBeVisible();
  assert.deepEqual(await drawerContrastFailures(page), [], "desktop drawer text below 4.5:1");

  const phone = await phoneContext(page);
  const mobile = await phone.newPage();
  await mobile.goto(`/transactions?selected=${state.hanoi}`);
  await expect(drawer(mobile)).toBeVisible();
  assert.deepEqual(await drawerContrastFailures(mobile), [], "phone sheet text below 4.5:1");
  await phone.close();
});

test("on the phone the drawer is a bottom sheet that traps Tab, closes on Escape, and keeps the list under it", async ({ page }) => {
  const phone = await phoneContext(page);
  const mobile = await phone.newPage();
  await mobile.goto("/transactions");
  const row = mobile.locator(`[data-master-item-id="${state.supermarket}"]`);
  await clickHydrated(row);
  const dialog = drawer(mobile);
  await expect(dialog).toBeVisible();
  const box = await dialog.boundingBox();
  assert.ok(box && box.y + box.height >= PHONE.height - 1 && box.width >= PHONE.width - 1, `the sheet sits at the bottom and spans the width: ${JSON.stringify(box)}`);

  for (let index = 0; index < 25; index += 1) {
    await mobile.keyboard.press("Tab");
    const inside = await mobile.evaluate(() => Boolean(document.activeElement?.closest("dialog")));
    assert.equal(inside, true, `Tab ${index + 1} must stay inside the open sheet`);
  }
  await mobile.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(row).toBeFocused();
  await expect(mobile.locator(`[data-master-item-id="${state.supermarket}"]`)).toBeVisible();
  await phone.close();
});

test("the phone close control and the action links are at least 44px", async ({ page }) => {
  const phone = await phoneContext(page);
  const mobile = await phone.newPage();
  await mobile.goto(`/transactions?selected=${state.supermarket}`);
  const dialog = drawer(mobile);
  await expect(dialog).toBeVisible();
  for (const target of [
    dialog.getByRole("button", { name: "Close", exact: true }),
    dialog.locator("summary", { hasText: "Void transaction" }),
    dialog.getByRole("link", { name: "Correct transaction" }),
  ]) {
    // Polled: the sheet slides in for 180ms, and the transform leaves sub-pixel error (43.9999px) in the box.
    // The 0.01px allowance is that float error only; the target itself must be 44px.
    await expect.poll(async () => {
      const box = await target.boundingBox();
      return box !== null && box.width >= 43.99 && box.height >= 43.99;
    }, { message: "every phone target is at least 44px" }).toBe(true);
  }
  await phone.close();
});

test("with reduced motion the drawer does not slide in", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize(DESKTOP);
  await page.goto(`/transactions?selected=${state.supermarket}`);
  const dialog = drawer(page);
  await expect(dialog).toBeVisible();
  const animation = await dialog.evaluate((element) => getComputedStyle(element).animationName);
  assert.equal(animation, "none", "reduced motion removes the drawer animation");
});

test("closing keeps the list page, its pager page and the scroll position", async ({ page }) => {
  await page.setViewportSize(DESKTOP);
  await page.goto("/transactions?page=2");
  const row = page.locator(".tx-row").first();
  await expect(row).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 120));
  const scrollBefore = await page.evaluate(() => window.scrollY);
  await clickHydrated(row);
  const dialog = drawer(page);
  await expect(dialog).toBeVisible();
  await expect(page).toHaveURL(/page=2/);
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(/page=2/);
  await expect(page).not.toHaveURL(/selected=/);
  const scrollAfter = await page.evaluate(() => window.scrollY);
  assert.ok(Math.abs(scrollAfter - scrollBefore) <= 2, `scroll kept (${scrollBefore} → ${scrollAfter})`);
});

test("the drawer over the list is captured in every state at 1440x900, 768x1024 and 390x844", async ({ page, browser }) => {
  const states = [
    ["drawer", state.supermarket],
    ["drawer-missing-rate", state.suggest],
    ["drawer-suggest-failed", state.failed],
    ["drawer-foreign", state.hanoi],
    ["drawer-unavailable", state.unavailable],
    ["drawer-pending", state.pending],
    ["drawer-transfer", state.transfer],
    ["drawer-settlement", state.settlement],
    ["drawer-voided", state.original],
    ["drawer-rate-changed", state.suggest, "&fx=changed"],
  ];
  for (const [name, id, extra = ""] of states) {
    await page.setViewportSize(DESKTOP);
    await page.goto(`/transactions?selected=${id}${extra}`);
    await expect(drawer(page)).toBeVisible();
    await capture(page, name, DESKTOP);
    assert.deepEqual((await drawerLayout(drawer(page))).small, [], `${name} at 1440: no drawer text under 12px`);
  }
  await page.goto(`/transactions?selected=${state.hanoi}`);
  await expect(drawer(page)).toBeVisible();
  await page.setViewportSize(TABLET);
  await capture(page, "drawer-foreign", TABLET);

  const phone = await browser.newContext({ viewport: PHONE, deviceScaleFactor: 1, isMobile: true, hasTouch: true, storageState: path.resolve(process.cwd(), AUTH_STATE_PATH) });
  const mobile = await phone.newPage();
  for (const [name, id, extra = ""] of states) {
    await mobile.goto(`/transactions?selected=${id}${extra}`);
    await expect(drawer(mobile)).toBeVisible();
    await capture(mobile, name, PHONE);
    assert.deepEqual((await drawerLayout(drawer(mobile))).small, [], `${name} at 390: no drawer text under 12px`);
  }
  // The override form (Enter my own) on desktop, opened from the suggestion.
  await page.setViewportSize(DESKTOP);
  await page.goto(`/transactions?selected=${state.suggest}`);
  await clickHydrated(drawer(page).getByRole("region", { name: "Reporting conversion" }).getByRole("button", { name: "Enter my own", exact: true }));
  await capture(page, "drawer-override", DESKTOP);
  await phone.close();
});
