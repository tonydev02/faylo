import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { AUTH_STATE_PATH } from "./constants.mjs";

// Issue #228: the polish after the redesign. Synthetic data only. The fixture seeds the owner; the tests check the drawer
// buttons (S16), the wording of the failure messages (S17), the notice looks (S18) and the loading screens (S19). The
// shots (FAYLO_228_SHOTS) are taken for the review and skip the checks.
const SUPABASE_URL = process.env.LOCAL_SUPABASE_URL ?? "";
const PUBLISHABLE_KEY = process.env.LOCAL_SUPABASE_PUBLISHABLE_KEY ?? "";
const OWNER_ID = process.env.FAYLO_BROWSER_TEST_OWNER_ID ?? "";
const SHOT_DIR = process.env.FAYLO_228_SHOTS ?? "";
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };

test.describe.configure({ mode: "serial" });

const state = {};

// The proxy's failure switches. Every test that sets one releases it in a finally block.
const control = async (request, data = {}) => {
  const response = await request.post(`${process.env.FAYLO_BROWSER_PROXY_URL}/__control`, { data: { fail: [], delay: 0, listTransactions: "ok", ...data } });
  assert.equal(response.status(), 200);
};

function tokyoDate(offsetDays = 0) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const get = (type) => parts.find((part) => part.type === type)?.value ?? "";
  const date = new Date(`${get("year")}-${get("month")}-${get("day")}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + offsetDays);
  return date.toISOString().slice(0, 10);
}

function tokyoToday() {
  return tokyoDate(0);
}

// The first day of this month in Tokyo, as the budget tables store it.
function currentMonthStart() {
  return `${tokyoToday().slice(0, 7)}-01`;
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

function psql(sql) {
  const container = process.env.FAYLO_DB_CONTAINER;
  assert.ok(container, "FAYLO_DB_CONTAINER is set by the browser runner");
  const result = spawnSync("docker", ["exec", container, "psql", "-X", "-q", "-A", "-t", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-c", sql], { encoding: "utf8" });
  assert.equal(result.status, 0, `psql failed: ${result.stderr}`);
  return result.stdout.trim();
}

async function apiJson(context, pathName, token, body) {
  const response = await context.fetch(`${SUPABASE_URL}${pathName}`, {
    method: "POST",
    headers: { apikey: PUBLISHABLE_KEY, Authorization: `Bearer ${token}`, "Content-Type": "application/json", Prefer: "return=representation" },
    data: body,
  });
  const text = await response.text();
  if (!response.ok()) throw new Error(`${pathName} failed (${response.status()}): ${text}`);
  return text.length > 0 ? JSON.parse(text) : null;
}

// A yen expense posted through the app's own RPC, with the identity conversion the app records for yen. Returns its id.
async function postExpense(context, token, { categoryId, amount, occurredOn, merchant }) {
  const id = await apiJson(context, "/rest/v1/rpc/post_transaction", token, {
    p_idempotency_key: randomUUID(),
    p_transaction_kind: "expense",
    p_occurred_on: occurredOn,
    p_amount: amount,
    p_currency_code: "JPY",
    p_category_id: categoryId,
    p_payment_method_id: null,
    p_entries: [],
    p_source: "manual",
    p_merchant: merchant,
    p_note: "Synthetic Issue 228 browser fixture; not real financial data.",
    p_adjustment_reason: null,
    p_occurred_at: new Date(Date.parse(`${occurredOn}T00:00:00.000Z`) - 9 * 60 * 60 * 1000).toISOString(),
  });
  await apiJson(context, "/rest/v1/rpc/record_transaction_reporting_fx_snapshot", token, {
    p_transaction_id: id,
    p_idempotency_key: randomUUID(),
    p_status: "resolved",
    p_rate_to_jpy: "1",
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
  return id;
}

// The defaults of test 24 in #228 (issue-195-loading): this month's overall default and one category default.
function seedDefaults() {
  const monthStart = currentMonthStart();
  psql(`INSERT INTO public.monthly_budget_defaults (user_id, effective_from_period_key, limit_jpy) VALUES ('${OWNER_ID}', '${monthStart}', 20000) ON CONFLICT DO NOTHING`);
  const gymId = psql(`SELECT id FROM public.categories WHERE user_id = '${OWNER_ID}' AND name = 'Gym' ORDER BY created_at LIMIT 1`);
  psql(`INSERT INTO public.category_budget_defaults (user_id, category_id, effective_from_period_key, limit_jpy) VALUES ('${OWNER_ID}', '${gymId}', '${monthStart}', 5000) ON CONFLICT DO NOTHING`);
}

// Waits for the drawer's slide-in and any other animation, so a shot is taken on the settled layout.
async function settled(page) {
  await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished)));
}

async function snap(page, name) {
  await settled(page);
  const { width } = page.viewportSize();
  await page.screenshot({ path: path.join(SHOT_DIR, `${name}-${width}.png`) });
}

async function visit(page, url) {
  await page.goto(url);
  await page.waitForLoadState("networkidle");
}

const drawerOf = (page) => page.getByRole("dialog");

// One state at both sizes. `steps` runs on the loaded page before the shot.
async function shotBoth(page, name, url, steps) {
  for (const viewport of [DESKTOP, PHONE]) {
    await page.setViewportSize(viewport);
    await visit(page, url);
    if (steps) await steps(page);
    await snap(page, name);
  }
}

// One state at both sizes with a proxy failure set for the whole load (always released).
async function shotFailing(request, page, name, failPath, url, steps) {
  await control(request, { fail: [failPath] });
  try {
    await shotBoth(page, name, url, steps);
  } finally {
    await control(request);
  }
}

// The shared looks (#228). A button is 44px high with a 10px radius; the colours are those of the approved mockup.
const PRIMARY = { height: 44, radius: "10px", background: "rgb(128, 199, 162)" };
const SECONDARY = { height: 44, radius: "10px" };
const DANGER = { height: 44, radius: "10px", background: "rgb(37, 25, 25)", color: "rgb(242, 197, 197)" };
const SUCCESS_BOX = { "background-color": "rgb(34, 43, 39)", color: "rgb(190, 216, 202)", "border-top-width": "0px", "border-top-left-radius": "10px", "padding-top": "12px", "padding-left": "16px", "font-size": "13px" };
const ERROR_BOX = { "background-color": "rgb(37, 25, 25)", color: "rgb(242, 197, 197)", "border-top-width": "1px", "border-top-color": "rgb(99, 63, 63)", "border-top-left-radius": "10px", "padding-top": "12px", "padding-left": "16px", "font-size": "13px" };
const WARNING_BOX = { ...SUCCESS_BOX, "background-color": "rgb(42, 36, 20)", color: "rgb(226, 210, 163)", "border-top-width": "1px", "border-top-color": "rgb(107, 90, 44)" };

async function expectBox(locator, box) {
  await expect(locator).toBeVisible();
  for (const [name, value] of Object.entries(box)) await expect(locator).toHaveCSS(name, value);
}

async function expectButton(locator, look) {
  await locator.page().mouse.move(1, 1);
  await expect(locator).toBeVisible();
  const box = await locator.boundingBox();
  assert.ok(Math.abs(box.height - look.height) <= 0.5, `height ${box.height}`);
  await expect(locator).toHaveCSS("border-top-left-radius", look.radius);
  if (look.background) await expect(locator).toHaveCSS("background-color", look.background);
  if (look.color) await expect(locator).toHaveCSS("color", look.color);
}

// The right edge of a button in a history row lines up with the row's content edge (the list's rows share it).
async function expectFlushWithRow(child) {
  const row = child.locator("xpath=ancestor::li[1]");
  const [button, item, padding] = await Promise.all([child.boundingBox(), row.boundingBox(), row.evaluate((node) => parseFloat(getComputedStyle(node).paddingRight))]);
  const contentRight = item.x + item.width - padding;
  assert.ok(Math.abs(button.x + button.width - contentRight) <= 1, `button right ${button.x + button.width}px, row content edge ${contentRight}px`);
}

// A button in an account form sits at the form's right edge (the form's buttons are right-aligned).
async function expectFlushWithForm(child) {
  const form = child.locator("xpath=ancestor::form[1]");
  const [button, frame] = await Promise.all([child.boundingBox(), form.boundingBox()]);
  assert.ok(Math.abs(button.x + button.width - (frame.x + frame.width)) <= 1, `button right ${button.x + button.width}px, form right ${frame.x + frame.width}px`);
  return { button, frame };
}

async function noSideScroll(page) {
  const fits = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
  assert.ok(fits, "the page does not scroll sideways");
}

// The loading screens (#228): records whether a loading shape is ever inserted into the document. Installed with an init script
// for a whole load, or with page.evaluate after a page has loaded (then it sees the client navigations that follow).
const WATCH_LOADING_SHAPES = () => {
  window.__loadingShapeSeen = false;
  const check = () => {
    if (document.querySelector("[data-loading-shape]")) window.__loadingShapeSeen = true;
  };
  new MutationObserver(check).observe(document, { childList: true, subtree: true });
  check();
};

function setSetUp(isSetUp) {
  if (isSetUp) {
    psql(`INSERT INTO public.category_setups (user_id, summary) VALUES ('${OWNER_ID}', '{}'::jsonb) ON CONFLICT (user_id) DO NOTHING`);
  } else {
    psql(`DELETE FROM public.category_setups WHERE user_id = '${OWNER_ID}'`);
  }
}

test("the fixture: accounts, gold, an archived account, and a Gym expense with its setup and budgets", async ({ request }) => {
  await control(request);
  const token = await authorised();
  const opened = tokyoDate(-60);
  state.token = token;
  state.bankId = await insertAccount(request, token, { name: "Everyday", account_kind: "bank", currency_code: "JPY", opening_balance: "842310", opening_as_of: opened });
  state.investmentId = await insertAccount(request, token, { name: "Brokerage", account_kind: "investment", currency_code: "JPY", opening_balance: "1000000", opening_as_of: opened });
  await recordValuation(request, token, state.investmentId, tokyoDate(-20), 1100000);
  await recordValuation(request, token, state.investmentId, tokyoDate(-10), 1182400);
  state.goldId = await insertAccount(request, token, { name: "Gold 24K", account_kind: "gold", currency_code: "JPY", opening_balance: "0", opening_as_of: opened });
  await recordGold(request, token, state.goldId, { kind: "starting", occurredOn: tokyoDate(-30), grams: 50, totalPaid: 550000 });
  await recordGold(request, token, state.goldId, { kind: "price", occurredOn: tokyoDate(-2), pricePerGram: 14850 });
  state.oldCashId = await insertAccount(request, token, { name: "Old cash", account_kind: "cash", currency_code: "JPY", opening_balance: "4200", opening_as_of: opened, status: "archived" });
  // The posting comes before the setup row: after #227 an expense cannot be posted under a top-level category once the setup exists.
  const gymId = psql(`INSERT INTO public.categories (user_id, kind, name) VALUES ('${OWNER_ID}', 'expense', 'Gym') RETURNING id`);
  state.expenseId = await postExpense(request, token, { categoryId: gymId, amount: "500", occurredOn: tokyoToday(), merchant: "Synthetic gym" });
  await postExpense(request, token, { categoryId: gymId, amount: "300", occurredOn: tokyoDate(-40), merchant: "Synthetic gym, earlier" });
  psql(`INSERT INTO public.category_setups (user_id, summary) VALUES ('${OWNER_ID}', '{}'::jsonb) ON CONFLICT (user_id) DO NOTHING`);
  psql(`INSERT INTO public.category_budgets (user_id, category_id, month_start, limit_jpy) VALUES ('${OWNER_ID}', '${gymId}', '${currentMonthStart()}', 5000) ON CONFLICT (user_id, month_start, category_id) DO UPDATE SET limit_jpy = EXCLUDED.limit_jpy`);
  psql(`INSERT INTO public.monthly_budgets (user_id, period_key, limit_jpy) VALUES ('${OWNER_ID}', '${currentMonthStart()}', 20000) ON CONFLICT (user_id, period_key) DO UPDATE SET limit_jpy = EXCLUDED.limit_jpy`);
});

// Table rows 6 to 13 of section 3 (#228): the new text of a failed load, the old text that must be gone, and the page.
const WORDING = [
  { id: 6, name: "transaction form: payment methods fail", fail: "/rest/v1/payment_methods", url: () => "/transactions?create=expense", texts: ["Accounts, categories, and payment methods could not be loaded. Try reloading the page."], old: ["Accounts, categories, and payment methods are unavailable. Try again after the transaction database migration is deployed."] },
  { id: 7, name: "Dashboard: payment methods fail (accounts and balances cards)", fail: "/rest/v1/payment_methods", url: () => "/", texts: ["Accounts are unavailable. Try reloading the Dashboard.", "Account balances are unavailable. Try reloading the Dashboard."], old: ["Accounts are unavailable. Check the account balance projection migration.", "Account balances are unavailable. Check the account balance projection migration."] },
  { id: 8, name: "Dashboard: monthly category rollup fails (spending and budget cards)", fail: "/rest/v1/rpc/monthly_category_rollup", url: () => "/", texts: ["Category spending is unavailable. Try reloading the Dashboard.", "Budget progress is unavailable. Try reloading the Dashboard."], old: ["Category spending is unavailable. Check the dashboard reporting migration.", "Budget progress is unavailable. Check the dashboard reporting migration."] },
  { id: 9, name: "Settings: payment methods fail", fail: "/rest/v1/payment_methods", url: () => "/settings", texts: ["Payment methods could not be loaded. Try reloading the page."], old: ["Payment methods are unavailable. Try again after the transaction database is available."] },
  { id: 10, name: "Accounts: investment values fail", fail: "/rest/v1/rpc/investment_account_values", url: (s) => `/accounts?selected=${s.investmentId}`, texts: ["Investment values could not be loaded. Try reloading the page."], old: ["Investment values could not be loaded. Try again after the account service is available."] },
  { id: 11, name: "Accounts: value history fails", fail: "/rest/v1/investment_valuations", url: (s) => `/accounts?selected=${s.investmentId}`, steps: async (p) => drawerOf(p).getByRole("button", { name: /^Value history/ }).click(), texts: ["Value history could not be loaded. Try reloading the page."], old: ["Value history could not be loaded. Try again after the account service is available."] },
  { id: 12, name: "Accounts: gold values fail", fail: "/rest/v1/rpc/investment_account_values", url: (s) => `/accounts?selected=${s.goldId}`, texts: ["Gold values could not be loaded. Try reloading the page."], old: ["Gold values could not be loaded. Try again after the account service is available."] },
  { id: 13, name: "Accounts: account balances fail (plain text with a retry link)", fail: "/rest/v1/rpc/account_balances_as_of", url: (s) => `/accounts?selected=${s.bankId}`, plain: true, texts: ["Account balances could not be loaded. Nothing was changed."], old: ["Account balances could not be loaded. Try again after the account service is available."] },
];

for (const [label, viewport] of [["1440x900", DESKTOP], ["390x844", PHONE]]) {
  const phone = viewport.width === 390;
  test.describe(`#228 drawer buttons, wording and notices at ${label}`, () => {
    test.use({ viewport });

    test("1. value history: Save value and Delete value use the shared buttons, Cancel first and flush with the row", async ({ page, request }) => {
      await control(request);
      const drawer = drawerOf(page);
      await visit(page, `/accounts?selected=${state.investmentId}`);
      await drawer.getByRole("button", { name: /^Value history/ }).click();
      await drawer.getByRole("button", { name: /^Edit value of / }).first().click();
      const save = drawer.getByRole("button", { name: "Save value", exact: true });
      const cancel = drawer.getByRole("button", { name: "Cancel", exact: true });
      await expectButton(save, PRIMARY);
      await expectButton(cancel, SECONDARY);
      assert.ok((await cancel.boundingBox()).x < (await save.boundingBox()).x, "Cancel comes first");
      await expectFlushWithRow(save);
      if (phone) await noSideScroll(page);
      await cancel.click();
      await drawer.getByRole("button", { name: /^Delete value of / }).first().click();
      const remove = drawer.getByRole("button", { name: "Delete value", exact: true });
      await expectButton(remove, DANGER);
      await expectButton(drawer.getByRole("button", { name: "Cancel", exact: true }), SECONDARY);
      await expectFlushWithRow(remove);
      if (phone) await noSideScroll(page);
    });

    test("2. invested so far: the save is the primary button and Cancel is a link back to the account", async ({ page }) => {
      await visit(page, `/accounts?selected=${state.investmentId}&invested=1`);
      const drawer = drawerOf(page);
      await expectButton(drawer.getByRole("button", { name: "Save invested so far", exact: true }), PRIMARY);
      const cancel = drawer.getByRole("link", { name: "Cancel", exact: true });
      await expectButton(cancel, SECONDARY);
      await expect(cancel).toHaveAttribute("href", `/accounts?selected=${state.investmentId}`);
      if (phone) await noSideScroll(page);
    });

    test("3. gold: the entry type group and the entry buttons use the shared looks", async ({ page }) => {
      await visit(page, `/accounts?selected=${state.goldId}`);
      const drawer = drawerOf(page);
      const group = drawer.getByRole("group", { name: "Entry type", exact: true });
      await expect(group).toHaveCSS("border-top-left-radius", "10px");
      const segments = group.getByRole("button");
      assert.equal(await segments.count(), 3);
      for (let index = 0; index < 3; index += 1) await expect(segments.nth(index)).toHaveCSS("border-top-left-radius", "7px");
      await expectButton(drawer.getByRole("button", { name: "Save entry", exact: true }), PRIMARY);
      await drawer.getByRole("button", { name: /^Entries/ }).click();
      await expectButton(drawer.getByRole("button", { name: /^Edit / }).first(), SECONDARY);
      await expectButton(drawer.getByRole("button", { name: /^Delete / }).first(), SECONDARY);
      await drawer.getByRole("button", { name: /^Edit / }).first().click();
      const row = drawer.locator("li.investment-history-edit").first();
      await expectButton(row.getByRole("button", { name: "Save entry", exact: true }), PRIMARY);
      const cancel = row.getByRole("button", { name: "Cancel", exact: true });
      await expectButton(cancel, SECONDARY);
      await expectFlushWithRow(row.getByRole("button", { name: "Save entry", exact: true }));
      if (phone) await noSideScroll(page);
      await cancel.click();
      await drawer.getByRole("button", { name: /^Delete / }).first().click();
      await expectButton(drawer.getByRole("button", { name: "Delete entry", exact: true }), DANGER);
      await expectFlushWithRow(drawer.getByRole("button", { name: "Delete entry", exact: true }));
    });

    test("4. account settings: Archive and Delete are danger buttons, right-aligned in their form", async ({ page }) => {
      await visit(page, `/accounts?selected=${state.bankId}&edit=1`);
      const drawer = drawerOf(page);
      for (const name of ["Archive account", "Delete account permanently"]) {
        const button = drawer.getByRole("button", { name, exact: true });
        await button.scrollIntoViewIfNeeded();
        await expectButton(button, DANGER);
        const { button: box, frame } = await expectFlushWithForm(button);
        if (phone) assert.ok(box.width < frame.width - 1, `${name} is not stretched across the form`);
      }
      if (phone) {
        await noSideScroll(page);
        const save = drawer.getByRole("button", { name: "Save account changes", exact: true });
        await expect(save.locator("xpath=ancestor::div[contains(@class,'transaction-drawer-actions')][1]")).toHaveCSS("position", "sticky");
      }
    });

    for (const wording of WORDING) {
      test(`${wording.id}. ${wording.name}`, async ({ page, request }) => {
        await control(request, { fail: [wording.fail] });
        try {
          await visit(page, wording.url(state));
          if (wording.steps) await wording.steps(page);
          const body = await page.locator("body").innerText();
          for (const text of wording.texts) {
            if (wording.plain) {
              await expect(page.getByText(text, { exact: true })).toBeVisible();
              await expect(drawerOf(page).getByRole("link", { name: "Try again", exact: true })).toBeVisible();
            } else {
              await expectBox(page.getByRole("alert").filter({ hasText: text }).first(), ERROR_BOX);
            }
            assert.ok(body.includes(text), `the page says: ${text}`);
          }
          for (const old of wording.old) assert.ok(!body.includes(old), `the old text is gone: ${old}`);
          assert.doesNotMatch(body, /migration|database|account service|storage is/i);
        } finally {
          await control(request);
        }
      });
    }

    test("14. saved notices use the success look; drawer and Settings placements are right", async ({ page }) => {
      const cases = [
        { url: "/accounts?notice=saved", text: "Account changes saved." },
        { url: `/accounts?selected=${state.bankId}&notice=saved`, text: "Account changes saved.", drawer: true },
        { url: `/transactions?selected=${state.expenseId}&notice=created`, text: "Transaction posted. The native amount and economic date are unchanged.", transaction: true },
        { url: "/settings?periodSaved=1", text: "Reporting period saved.", settings: true },
        { url: "/settings?methodSaved=1", text: "Payment method name updated." },
      ];
      for (const item of cases) {
        await visit(page, item.url);
        const notice = page.getByRole("status").filter({ hasText: item.text }).first();
        await expectBox(notice, SUCCESS_BOX);
        if (item.drawer) await expect(notice).toHaveCSS("margin-top", "14px");
        if (item.transaction) {
          const [note, primary] = await Promise.all([notice.boundingBox(), page.locator(".transaction-inspector-primary").boundingBox()]);
          assert.ok(Math.abs(primary.y - (note.y + note.height) - 14) <= 1, `the notice sits 14px above the drawer's content (gap ${primary.y - (note.y + note.height)}px)`);
        }
        if (item.settings) {
          const [note, heading] = await Promise.all([notice.boundingBox(), page.locator("#general h2").first().boundingBox()]);
          assert.ok(note.y >= heading.y + heading.height + 8, `the notice is at least 8px below the General heading (gap ${note.y - (heading.y + heading.height)}px)`);
        }
        if (phone) await noSideScroll(page);
      }
    });

    test("15. a refused rate change is a warning notice, and sits 14px above the drawer's content", async ({ page }) => {
      await visit(page, `/transactions?selected=${state.expenseId}&fx=changed`);
      const notice = page.getByRole("status").filter({ hasText: "Frankfurter's rate changed before you confirmed" }).first();
      await expect(notice).toHaveClass("cat-notice is-warning");
      await expectBox(notice, WARNING_BOX);
      const [note, primary] = await Promise.all([notice.boundingBox(), page.locator(".transaction-inspector-primary").boundingBox()]);
      assert.ok(Math.abs(primary.y - (note.y + note.height) - 14) <= 1, `the notice sits 14px above the drawer's content (gap ${primary.y - (note.y + note.height)}px)`);
    });

    test("16. failed include and exclude notices use the error look, with the same top gap in the drawer", async ({ page }) => {
      await visit(page, "/accounts?notice=include-failed");
      await expectBox(page.getByRole("status").filter({ hasText: "The account could not be included in net worth. Try again." }).first(), ERROR_BOX);
      await visit(page, `/accounts?selected=${state.bankId}&notice=exclude-failed`);
      const notice = page.getByRole("status").filter({ hasText: "The account could not be excluded from net worth. Try again." }).first();
      await expectBox(notice, ERROR_BOX);
      await expect(notice).toHaveCSS("margin-top", "14px");
      if (phone) await noSideScroll(page);
    });

    test("17. the archived account note is plain text, with no edge", async ({ page }) => {
      await visit(page, `/accounts?selected=${state.oldCashId}&edit=1`);
      const note = page.getByRole("note").filter({ hasText: "Archived accounts are read-only" });
      await expect(note).toBeVisible();
      await expect(note).toHaveCSS("border-top-width", "0px");
    });

    test("18. a refused delete is an error box; an empty name is a plain field error", async ({ page }) => {
      await visit(page, `/accounts?selected=${state.bankId}&edit=1`);
      const drawer = drawerOf(page);
      await drawer.locator("#delete-account-confirmation").fill("Wrong");
      await drawer.getByRole("button", { name: "Delete account permanently", exact: true }).click();
      await expectBox(drawer.locator("[data-refusal-message]"), ERROR_BOX);
      await drawer.locator("#rename-account").fill("   ");
      await drawer.getByRole("button", { name: "Save account changes", exact: true }).click();
      const fieldError = drawer.getByText("Enter an account name.", { exact: true });
      await expect(fieldError).toBeVisible();
      await expect(fieldError).toHaveCSS("border-top-width", "0px");
      await expect(fieldError).toHaveCSS("color", "rgb(242, 197, 197)");
    });

    test("20. reduced motion: the loading shapes do not animate, and the status is busy", async ({ page, request }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await control(request, { delay: 4000 });
      try {
        for (const [url, name] of [["/categories", "Loading categories"], ["/categories/defaults", "Loading default budgets"]]) {
          await page.goto(url, { waitUntil: "commit" });
          const shape = page.locator("[data-loading-shape]:visible").first();
          await expect(shape).toBeVisible({ timeout: 30_000 });
          await expect(shape).toHaveCSS("animation-name", "none");
          await expect(page.getByRole("status", { name })).toHaveAttribute("aria-busy", "true");
        }
      } finally {
        await control(request);
      }
    });

    test("21. /categories/setup has no loading shape during its whole load", async ({ page, request }) => {
      await page.addInitScript(WATCH_LOADING_SHAPES);
      setSetUp(false);
      try {
        await control(request, { delay: 4000 });
        await page.goto("/categories/setup", { waitUntil: "commit" });
        await page.waitForLoadState("networkidle", { timeout: 30_000 });
        assert.equal(await page.evaluate(() => window.__loadingShapeSeen), false, "no loading shape was inserted");
      } finally {
        setSetUp(true);
        await control(request);
      }
    });

    test("22. search-param navigations on Categories keep the page, with no loading shape", async ({ page, request }) => {
      await visit(page, "/categories");
      await expect(page.locator("h1:visible")).toBeVisible();
      await page.waitForLoadState("networkidle");
      await page.evaluate(WATCH_LOADING_SHAPES);
      await control(request, { delay: 1500 });
      const expectNoShape = async () => assert.equal(await page.evaluate(() => window.__loadingShapeSeen), false, "no loading shape was inserted");
      try {
        // a. Previous period
        await page.getByRole("link", { name: "Previous period", exact: true }).click({ timeout: 30_000 });
        await page.waitForTimeout(700);
        await expect(page.locator(".cat-page")).toBeVisible();
        await expect(page).toHaveURL(/[?&]month=/, { timeout: 30_000 });
        await expectNoShape();
        // b. the Income tab, then the Expenses tab
        await page.getByRole("tab", { name: /^Income/ }).click({ timeout: 30_000 });
        await page.waitForTimeout(700);
        await expect(page.locator(".cat-page")).toBeVisible();
        await expect(page).toHaveURL(/[?&]tab=income/, { timeout: 30_000 });
        await expectNoShape();
        await page.getByRole("tab", { name: /^Expenses/ }).click({ timeout: 30_000 });
        await expect(page.getByRole("tab", { name: /^Expenses/ })).toHaveAttribute("aria-selected", "true", { timeout: 30_000 });
        await expectNoShape();
        // c. the monthly budget link opens its dialog; Escape closes it. In a past month the link reads "Set" when no budget
        // was set for that month (this run is in November), so the name is matched either way.
        await page.getByRole("link", { name: /^(Set|Edit) monthly budget$/ }).click({ timeout: 30_000 });
        await page.waitForTimeout(700);
        await expect(page.locator(".cat-page")).toBeVisible();
        await expect(drawerOf(page)).toBeVisible({ timeout: 30_000 });
        await expectNoShape();
        await page.keyboard.press("Escape");
        await expect(drawerOf(page)).toBeHidden({ timeout: 30_000 });
        // d. back, once: the page the URL names comes back (not part of the hold; see the PR)
        const before = page.url();
        await page.goBack();
        await expect(page).not.toHaveURL(before, { timeout: 30_000 });
        await expect(page.locator("h1:visible")).toBeVisible({ timeout: 30_000 });
        await expectNoShape();
      } finally {
        await control(request);
      }
    });

    test("23. Default budgets: opening a default's dialog shows no loading shape", async ({ page, request }) => {
      await visit(page, "/categories/defaults");
      await expect(page.locator("h1:visible")).toBeVisible();
      await page.waitForLoadState("networkidle");
      await page.evaluate(WATCH_LOADING_SHAPES);
      await control(request, { delay: 2000 });
      try {
        await page.getByRole("link", { name: /^(Set|Edit) default for Monthly budget$/ }).click({ timeout: 30_000 });
        await expect(drawerOf(page)).toBeVisible({ timeout: 30_000 });
        assert.equal(await page.evaluate(() => window.__loadingShapeSeen), false, "no loading shape was inserted");
      } finally {
        await control(request);
      }
    });

    test("25. the Dashboard's monthly totals card says it could not be loaded, and asks for a reload", async ({ page, request }) => {
      await control(request, { fail: ["/rest/v1/rpc/monthly_dashboard_totals"] });
      try {
        await visit(page, "/");
        await expectBox(page.getByRole("alert").filter({ hasText: "Monthly totals could not be loaded. Try reloading the Dashboard." }).first(), ERROR_BOX);
      } finally {
        await control(request);
      }
    });

    test("26a. Categories: a monthly budget that could not be loaded is an error box in its drawer", async ({ page, request }) => {
      await control(request, { fail: ["/rest/v1/rpc/budgets_in_effect"] });
      try {
        await visit(page, "/categories?selected=monthly");
        await expectBox(drawerOf(page).getByRole("alert").filter({ hasText: "Monthly budget could not be loaded" }).first(), ERROR_BOX);
      } finally {
        await control(request);
      }
    });

    test("26b. Categories: a create form whose categories are unavailable shows an error box", async ({ page, request }) => {
      await control(request, { fail: ["/rest/v1/payment_methods"] });
      try {
        await visit(page, "/categories?create=category");
        await expectBox(drawerOf(page).getByRole("alert").filter({ hasText: "Categories are unavailable" }).first(), ERROR_BOX);
      } finally {
        await control(request);
      }
    });

    // Browser Back with an unsaved edit asks first (#228). Dismiss keeps the drawer and the typed text; accept goes back.
    async function expectBackAsks(page, field, typed, dirtyUrl) {
      // Every dialog is recorded and answered by the test, so a second prompt for one Back is counted, not left open.
      const prompts = [];
      page.on("dialog", (dialog) => prompts.push(dialog));
      const back = () => page.evaluate(() => window.history.back());
      await back();
      await expect.poll(() => prompts.length, { timeout: 10_000 }).toBe(1);
      assert.match(prompts[0].message(), /unsaved changes/);
      await prompts[0].dismiss();
      await expect(page).toHaveURL(dirtyUrl);
      await expect(field).toHaveValue(typed);
      assert.equal(prompts.length, 1, "one prompt for the first Back");
      await back();
      await expect.poll(() => prompts.length, { timeout: 10_000 }).toBe(2);
      await prompts[1].accept();
      await expect(drawerOf(page)).toBeHidden();
      await expect(page).not.toHaveURL(dirtyUrl);
      assert.equal(prompts.length, 2, "one prompt for the second Back");
    }

    async function editGymBudget(page) {
      await page.locator(".cat-row-open").filter({ hasText: "Gym" }).click();
      const drawer = drawerOf(page);
      await expect(drawer).toBeVisible();
      await drawer.getByRole("button", { name: "Edit budget", exact: true }).click();
      const field = drawer.getByLabel("Monthly limit · JPY");
      await field.fill("7000");
      await expect(field).toHaveValue("7,000");
      return field;
    }

    test("27. Categories: Back with an unsaved budget asks first", async ({ page }) => {
      await visit(page, "/categories");
      await expectBackAsks(page, await editGymBudget(page), "7,000", /[?&]selected=/);
    });

    test("28. Categories reached from Settings by a link: Back with an unsaved budget asks first", async ({ page }) => {
      await visit(page, "/settings");
      await page.getByRole("link", { name: "Manage categories" }).click();
      await expect(page).toHaveURL(/\/categories/);
      await expectBackAsks(page, await editGymBudget(page), "7,000", /[?&]selected=/);
    });

    test("29. Default budgets: Back with an unsaved default asks first", async ({ page }) => {
      await visit(page, "/categories/defaults");
      await page.getByRole("link", { name: /^(Set|Edit) default for Monthly budget$/ }).click();
      const field = drawerOf(page).getByLabel("Monthly limit · JPY");
      await field.fill("7000");
      await expect(field).toHaveValue("7,000");
      await expectBackAsks(page, field, "7,000", /[?&]selected=/);
    });

    test("30. Accounts: Back with an unsaved account name asks first", async ({ page }) => {
      await visit(page, "/accounts");
      await page.locator(`[data-master-item-id="${state.bankId}"]`).click();
      const drawer = drawerOf(page);
      await expect(drawer).toBeVisible();
      await drawer.getByRole("button", { name: /^Account settings/ }).click();
      const field = drawer.getByLabel("Account name", { exact: true });
      await field.fill("Everyday renamed");
      await expectBackAsks(page, field, "Everyday renamed", /[?&]selected=/);
    });

    test("31. Transactions: Back with an unsaved amount asks first", async ({ page }) => {
      await visit(page, "/transactions");
      // The link, not a goto: Back must stay in the same document, or the browser's own unload prompt answers instead.
      await page.getByRole("link", { name: "Add transaction", exact: true }).click();
      await expect(page).toHaveURL(/[?&]create=expense/);
      const field = drawerOf(page).getByLabel("Amount", { exact: true });
      await field.fill("700");
      await expect(field).toHaveValue("700");
      await expectBackAsks(page, field, "700", /[?&]create=expense/);
    });

    // Forward and Back over several entries (#219): a declined move returns to the entry it left, not one step forward.
    async function expectMoveAsks(page, field, typed, dirtyUrl, move) {
      const prompts = [];
      page.on("dialog", (dialog) => prompts.push(dialog));
      const index = () => page.evaluate(() => window.navigation.currentEntry.index);
      const before = await index();
      const entries = await page.evaluate(() => window.navigation.entries().length);
      await page.evaluate((delta) => window.history.go(delta), move);
      await expect.poll(() => prompts.length, { timeout: 10_000 }).toBe(1);
      assert.match(prompts[0].message(), /unsaved changes/);
      await prompts[0].dismiss();
      await expect.poll(index).toBe(before);
      assert.equal(await page.evaluate(() => window.navigation.entries().length), entries, "no history entry is added or lost");
      await expect(page).toHaveURL(dirtyUrl);
      await expect(field).toHaveValue(typed);
      assert.equal(prompts.length, 1, "one prompt for a declined move");
      await page.evaluate((delta) => window.history.go(delta), move);
      await expect.poll(() => prompts.length, { timeout: 10_000 }).toBe(2);
      await prompts[1].accept();
      await expect.poll(index).toBe(before + move);
      assert.equal(prompts.length, 2, "one prompt for the accepted move");
    }

    async function openBank(page) {
      await page.locator(`[data-master-item-id="${state.bankId}"]`).click();
      await expect(page).toHaveURL(/[?&]selected=/);
      await expect(drawerOf(page)).toBeVisible();
    }

    async function closeWithEscape(page) {
      await page.keyboard.press("Escape");
      await expect(page).not.toHaveURL(/[?&]selected=/);
      await expect(drawerOf(page)).toBeHidden();
    }

    async function editBankName(page) {
      const drawer = drawerOf(page);
      await drawer.getByRole("button", { name: /^Account settings/ }).click();
      const field = drawer.getByLabel("Account name", { exact: true });
      await field.fill("Everyday renamed");
      return field;
    }

    test("32. Accounts: Forward with an unsaved name asks first and stays on the same entry", async ({ page }) => {
      await visit(page, "/accounts");
      await openBank(page);
      await closeWithEscape(page);
      await page.evaluate(() => window.history.back());
      await expect(page).toHaveURL(/[?&]selected=/);
      await expect(drawerOf(page)).toBeVisible();
      await expectMoveAsks(page, await editBankName(page), "Everyday renamed", /[?&]selected=/, 1);
      await expect(drawerOf(page)).toBeHidden();
    });

    test("33. Accounts: Back over two entries with an unsaved name asks first and stays on the same entry", async ({ page }) => {
      await visit(page, "/accounts");
      await openBank(page);
      await closeWithEscape(page);
      await openBank(page);
      await expectMoveAsks(page, await editBankName(page), "Everyday renamed", /[?&]selected=/, -2);
    });

    test("34. Categories: Forward with an unsaved budget asks first and stays on the same entry", async ({ page }) => {
      await visit(page, "/categories");
      await page.locator(".cat-row-open").filter({ hasText: "Gym" }).click();
      await expect(drawerOf(page)).toBeVisible();
      await closeWithEscape(page);
      await page.evaluate(() => window.history.back());
      const drawer = drawerOf(page);
      await expect(drawer).toBeVisible();
      await drawer.getByRole("button", { name: "Edit budget", exact: true }).click();
      const field = drawer.getByLabel("Monthly limit · JPY");
      await field.fill("7000");
      await expect(field).toHaveValue("7,000");
      await expectMoveAsks(page, field, "7,000", /[?&]selected=/, 1);
      await expect(drawerOf(page)).toBeHidden();
    });

    test("35. Accounts: Escape right after a save closes the drawer", async ({ page, request }) => {
      // The race made certain: frames run 600 ms late, and the answer to the close is held for 1500 ms.
      await page.addInitScript(() => {
        const timers = new Map();
        let last = 0;
        window.requestAnimationFrame = (callback) => {
          last += 1;
          const id = last;
          timers.set(id, window.setTimeout(() => { timers.delete(id); callback(performance.now()); }, 600));
          return id;
        };
        window.cancelAnimationFrame = (id) => { window.clearTimeout(timers.get(id)); timers.delete(id); };
      });
      await visit(page, `/accounts?selected=${state.bankId}&edit=1`);
      await page.route((url) => url.pathname === "/accounts" && !url.searchParams.has("selected"), async (route) => {
        if (route.request().headers().rsc) await new Promise((resolve) => setTimeout(resolve, 1500));
        await route.continue();
      });
      try {
        await page.locator("#rename-account").fill("Everyday plus");
        await drawerOf(page).getByRole("button", { name: "Save account changes", exact: true }).click();
        await expect(page).toHaveURL(/notice=saved/);
        await page.keyboard.press("Escape");
        await expect(drawerOf(page)).toBeHidden({ timeout: 10_000 });
        await expect(page).not.toHaveURL(/[?&](selected|listScroll)=/);
      } finally {
        await page.unrouteAll({ behavior: "ignoreErrors" });
        await api(request, "PATCH", `/rest/v1/accounts?id=eq.${state.bankId}`, state.token, { name: "Everyday" });
      }
    });

    test("36. Categories: Back over two entries to Settings with an unsaved budget asks first and stays", async ({ page }) => {
      await visit(page, "/settings");
      await page.getByRole("link", { name: "Manage categories" }).click();
      await expect(page).toHaveURL(/\/categories/);
      await expectMoveAsks(page, await editGymBudget(page), "7,000", /\/categories\?.*selected=/, -2);
      await expect(page).toHaveURL(/\/settings$/);
      await expect(page.getByRole("heading", { name: "Settings", exact: true }).first()).toBeVisible();
    });

    test("37. A browser without the Navigation API: one step Back with an unsaved budget still asks and stays", async ({ page }) => {
      await page.addInitScript(() => Object.defineProperty(window, "navigation", { value: undefined, configurable: true }));
      await visit(page, "/categories");
      expect(await page.evaluate(() => typeof window.navigation)).toBe("undefined");
      await expectBackAsks(page, await editGymBudget(page), "7,000", /[?&]selected=/);
    });
  });
}

test("shots: the states of #228 at 1440 and 390, saved to FAYLO_228_SHOTS", async ({ page, request }) => {
  test.skip(!SHOT_DIR, "the shots are taken on request (FAYLO_228_SHOTS)");
  // About 40 states at two sizes take longer than the default 180 s test timeout.
  test.setTimeout(480_000);
  await control(request);
  const { bankId, investmentId, goldId, oldCashId, expenseId } = state;
  const brokerage = `/accounts?selected=${investmentId}`;
  const everyday = `/accounts?selected=${bankId}`;
  const openHistory = async (p) => drawerOf(p).getByRole("button", { name: /^Value history/ }).click();
  const openEntries = async (p) => drawerOf(p).getByRole("button", { name: /^Entries/ }).click();

  // Drawer states: value history (edit and delete), invested so far, gold entries, account settings.
  await shotBoth(page, "value-edit", brokerage, async (p) => {
    await openHistory(p);
    await drawerOf(p).getByRole("button", { name: /^Edit value of / }).first().click();
  });
  await shotBoth(page, "value-delete", brokerage, async (p) => {
    await openHistory(p);
    await drawerOf(p).getByRole("button", { name: /^Delete value of / }).first().click();
  });
  await shotBoth(page, "invested", `${brokerage}&invested=1`);
  await shotBoth(page, "gold-add", `/accounts?selected=${goldId}`);
  await shotBoth(page, "gold-edit", `/accounts?selected=${goldId}`, async (p) => {
    await openEntries(p);
    await drawerOf(p).getByRole("button", { name: /^Edit / }).first().click();
    await drawerOf(p).locator("li.investment-history-edit").getByRole("button", { name: "Save entry", exact: true }).scrollIntoViewIfNeeded();
  });
  await shotBoth(page, "gold-delete", `/accounts?selected=${goldId}`, async (p) => {
    await openEntries(p);
    await drawerOf(p).getByRole("button", { name: /^Delete / }).first().click();
  });
  await shotBoth(page, "account-settings", `${everyday}&edit=1`, async (p) => {
    await drawerOf(p).getByRole("button", { name: "Archive account", exact: true }).scrollIntoViewIfNeeded();
  });
  await shotBoth(page, "account-settings-delete", `${everyday}&edit=1`, async (p) => {
    await drawerOf(p).getByRole("button", { name: "Delete account permanently", exact: true }).scrollIntoViewIfNeeded();
  });

  // The pages of the wording and notice tests (#228 section 6.1, tests 6 to 18). Failures are set on the proxy.
  await shotFailing(request, page, "t06a", "/rest/v1/payment_methods", "/transactions?create=expense");
  await shotFailing(request, page, "t07a", "/rest/v1/payment_methods", "/");
  await shotFailing(request, page, "t08a", "/rest/v1/rpc/monthly_category_rollup", "/", async (p) => {
    await p.getByRole("alert").filter({ hasText: "Category spending" }).first().scrollIntoViewIfNeeded();
  });
  await shotFailing(request, page, "t08b", "/rest/v1/rpc/monthly_dashboard_totals", "/", async (p) => {
    await p.getByRole("alert").filter({ hasText: "Monthly totals could not be loaded" }).first().scrollIntoViewIfNeeded();
  });
  await shotFailing(request, page, "t09a", "/rest/v1/payment_methods", "/settings", async (p) => {
    await p.getByRole("alert").filter({ hasText: "Payment methods" }).first().scrollIntoViewIfNeeded();
  });
  await shotFailing(request, page, "t10a", "/rest/v1/rpc/investment_account_values", brokerage);
  await shotFailing(request, page, "t11a", "/rest/v1/investment_valuations", brokerage, openHistory);
  await shotFailing(request, page, "t12a", "/rest/v1/rpc/investment_account_values", `/accounts?selected=${goldId}`);
  await shotFailing(request, page, "t13a", "/rest/v1/rpc/account_balances_as_of", everyday);
  await shotBoth(page, "t14a", "/accounts?notice=saved");
  await shotBoth(page, "t14b", `${everyday}&notice=saved`);
  await shotBoth(page, "t14c", `/transactions?selected=${expenseId}&notice=created`);
  await shotBoth(page, "t14d", "/settings?periodSaved=1");
  await shotBoth(page, "t14e", "/settings?methodSaved=1", async (p) => {
    await p.getByRole("status").filter({ hasText: "Payment method name updated." }).scrollIntoViewIfNeeded();
  });
  await shotBoth(page, "t15a", `/transactions?selected=${expenseId}&fx=changed`);
  await shotBoth(page, "t16a", "/accounts?notice=include-failed");
  await shotBoth(page, "t16b", `${everyday}&notice=exclude-failed`);
  await shotBoth(page, "t17a", `/accounts?selected=${oldCashId}&edit=1`);
  await shotBoth(page, "t18a", `${everyday}&edit=1`, async (p) => {
    await p.locator("#delete-account-confirmation").fill("Wrong");
    await drawerOf(p).getByRole("button", { name: "Delete account permanently", exact: true }).click();
    await p.locator("[data-refusal-message]").waitFor();
  });
  await shotBoth(page, "t18b", `${everyday}&edit=1`, async (p) => {
    await p.locator("#rename-account").fill("   ");
    await drawerOf(p).getByRole("button", { name: "Save account changes", exact: true }).click();
    await expect(p.locator("#rename-account")).toBeFocused();
  });
  await shotFailing(request, page, "t19a", "/rest/v1/rpc/budgets_in_effect", "/categories?selected=monthly", async (p) => {
    await expect(drawerOf(p).getByRole("alert").filter({ hasText: "Monthly budget could not be loaded" }).first()).toBeVisible();
  });
  await shotFailing(request, page, "t19b", "/rest/v1/payment_methods", "/categories?create=category", async (p) => {
    await expect(drawerOf(p).getByRole("alert").filter({ hasText: "Categories are unavailable" }).first()).toBeVisible();
  });

  // The Categories pages and their loading screens (#228 section 5). The loading shots wait 1500 ms, not for a shape.
  await shotBoth(page, "categories", "/categories");
  await shotBoth(page, "defaults", "/categories/defaults");
  for (const [name, url] of [["categories-loading", "/categories"], ["defaults-loading", "/categories/defaults"]]) {
    await control(request, { delay: 4000 });
    try {
      for (const viewport of [DESKTOP, PHONE]) {
        await page.setViewportSize(viewport);
        await page.goto(url, { waitUntil: "commit" });
        await page.waitForTimeout(1500);
        // Not snap(): the skeleton's pulse is an endless animation, so waiting for all animations to finish never returns.
        await page.screenshot({ path: path.join(SHOT_DIR, `${name}-${viewport.width}.png`) });
      }
    } finally {
      await control(request);
    }
  }
  // Last: the defaults change what the Categories pages show.
  seedDefaults();
  await shotBoth(page, "defaults-set", "/categories/defaults");
});

test("shots of #219 at 1440 and 390, saved to FAYLO_219_SHOTS", async ({ page, request }) => {
  const dir = process.env.FAYLO_219_SHOTS ?? "";
  test.skip(!dir, "the shots are taken on request (FAYLO_219_SHOTS)");
  test.setTimeout(480_000);
  await control(request);
  const shoot = async (name) => {
    await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
    const { width, height } = page.viewportSize();
    await page.screenshot({ path: path.join(dir, `${name}-${width}x${height}.png`) });
  };
  const both = async (name, url, steps) => {
    for (const viewport of [DESKTOP, PHONE]) {
      await page.setViewportSize(viewport);
      await visit(page, url);
      if (steps) await steps(viewport);
      await settled(page);
      await page.waitForTimeout(400);
      await shoot(name);
    }
  };
  // The database's rules: a category with postings never takes a child, and once the setup row exists nothing is posted
  // directly under a top-level category (#227). So the posted categories stay flat, and the parent with a child has no postings.
  const make = (name, parent) => psql(`INSERT INTO public.categories (user_id, kind, name, parent_id) VALUES ('${OWNER_ID}', 'expense', '${name}', ${parent ? `'${parent}'` : "NULL"}) RETURNING id`);
  const events = make("Events");
  const child = make("Tickets", events);
  const entertainment = make("Entertainment");
  const subscriptions = make("Subscriptions");
  const card = page.getByRole("region", { name: "Spending by category", exact: true });
  setSetUp(false);
  try {
    await postExpense(request, state.token, { categoryId: entertainment, amount: "17200", occurredOn: tokyoToday(), merchant: "Synthetic event" });
    await postExpense(request, state.token, { categoryId: subscriptions, amount: "15800", occurredOn: tokyoToday(), merchant: "Synthetic plan" });
    await both("dashboard-flat", "/", () => card.scrollIntoViewIfNeeded());
  } finally {
    // Accepted only while the owner has no category default, so seedDefaults() stays at the very end.
    setSetUp(true);
  }
  await both("category-add", "/categories?create=category");
  await both("category-move", `/categories?selected=${child}&open=${events}`, async () => {
    await drawerOf(page).getByRole("button", { name: "Category settings" }).click();
    await page.locator(`#category-move-${child}`).scrollIntoViewIfNeeded();
  });
  await both("settings-empty", "/settings", () => page.locator(".settings-empty").scrollIntoViewIfNeeded());
  await both("header-search-closed", "/transactions");
  await both("header-search-open", "/transactions", async (viewport) => {
    if (viewport === PHONE) await page.getByRole("button", { name: "Search transactions" }).click();
    else await page.locator("#header-search-input").focus();
  });
  await both("accounts-loaded", "/accounts");
  await control(request, { delay: 4000 });
  try {
    for (const viewport of [DESKTOP, PHONE]) {
      await page.setViewportSize(viewport);
      await page.goto("/accounts", { waitUntil: "commit" });
      await expect(page.locator('[data-loading-shape="list"]')).toBeVisible();
      await shoot("accounts-loading");
    }
  } finally {
    await control(request);
  }
  // Last: the defaults change what the Categories pages show.
  seedDefaults();
  await both("defaults-overall", "/categories/defaults");
});
