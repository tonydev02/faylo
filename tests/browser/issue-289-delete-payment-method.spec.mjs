import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { AUTH_STATE_PATH } from "./constants.mjs";
import { waitForHydration } from "./hydration.mjs";
import { showArchivedMethods } from "./payment-method-drawer.mjs";

// #289: a payment method that no transaction uses can be deleted, active or archived. Synthetic rows in this run's own
// owner's data (local Supabase only).
const SUPABASE_URL = process.env.LOCAL_SUPABASE_URL ?? "";
const PUBLISHABLE_KEY = process.env.LOCAL_SUPABASE_PUBLISHABLE_KEY ?? "";
const OWNER_ID = process.env.FAYLO_BROWSER_TEST_OWNER_ID ?? "";
const SHOT_DIR = process.env.FAYLO_289_SHOTS_DIR ?? "";
const state = {};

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

async function addMethod(request, name, { archived = false } = {}) {
  const [method] = await api(request, "POST", "/rest/v1/payment_methods", [{ user_id: OWNER_ID, name, method_kind: "debit_card", linked_account_id: state.account.id }]);
  if (archived) await archive(request, method);
  return method;
}

const archive = (request, method) => api(request, "PATCH", `/rest/v1/payment_methods?id=eq.${method.id}`, { archived_at: new Date().toISOString() });

const post = (request, method) => api(request, "POST", "/rest/v1/rpc/post_transaction", {
  p_idempotency_key: randomUUID(), p_transaction_kind: "expense", p_occurred_on: "2026-10-05", p_amount: "500", p_currency_code: "JPY",
  p_category_id: state.category.id, p_payment_method_id: method.id, p_entries: [{ account_id: state.account.id, amount: "-500", currency_code: "JPY" }],
  p_source: "manual", p_merchant: "Coffee", p_note: "Synthetic Issue 289 browser fixture; not real financial data.", p_adjustment_reason: null, p_occurred_at: null,
});

const methodRow = (page, name) => page.locator("#transactions .settings-method-row").filter({ has: page.getByText(name, { exact: true }) });
const drawerOf = (page, name) => page.getByRole("dialog", { name, exact: true });
const deleteToggle = (scope) => scope.getByRole("button", { name: "Delete this payment method", exact: true });
const deleteButton = (scope) => scope.getByRole("button", { name: "Delete payment method", exact: true });
const deletedNotice = (page) => page.getByRole("status").filter({ hasText: "Payment method deleted." });

async function openMethod(page, name) {
  await waitForHydration(methodRow(page, name));
  await methodRow(page, name).click();
  const drawer = drawerOf(page, name);
  await expect(drawer).toBeVisible();
  return drawer;
}

async function shot(page, name) {
  if (!SHOT_DIR) return;
  await mkdir(SHOT_DIR, { recursive: true });
  await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished)));
  await page.screenshot({ path: path.join(SHOT_DIR, `${name}-${page.viewportSize().width}.png`), caret: "initial" });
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
  [state.account] = await api(request, "POST", "/rest/v1/accounts", [{ user_id: OWNER_ID, name: `Everyday account ${suffix}`, account_kind: "bank", currency_code: "JPY", opening_balance: "100000", opening_as_of: "2026-09-01" }]);
  [state.category] = await api(request, "POST", "/rest/v1/categories", [{ user_id: OWNER_ID, kind: "expense", name: `Food ${suffix}` }]);
});

for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  test.describe(`at ${viewport.width}`, () => {
    test.use({ viewport });

    test("an unused active method: Cancel leaves it, Delete removes it and nothing else", async ({ page, request }) => {
      const name = `Spare card ${viewport.width}`;
      await addMethod(request, name);
      const prompts = [];
      page.on("dialog", async (dialog) => {
        prompts.push(dialog.type());
        await dialog.accept();
      });
      await page.goto("/settings");
      const drawer = await openMethod(page, name);
      await expect(drawer.getByRole("button", { name: "Archive this payment method", exact: true })).toBeVisible();
      await shot(page, "1-unused-active");

      await expect(deleteButton(drawer)).toBeHidden();
      await deleteToggle(drawer).click();
      await expect(drawer.getByText(`Delete ${name}? It has no transactions.`, { exact: true })).toBeVisible();
      await deleteButton(drawer).scrollIntoViewIfNeeded();
      await shot(page, "2-unused-active-confirm");
      await drawer.locator(".settings-delete").getByRole("button", { name: "Cancel", exact: true }).click();
      await expect(deleteButton(drawer)).toBeHidden();
      await expect(deleteToggle(drawer)).toBeFocused();
      await expect(methodRow(page, name)).toHaveCount(1);

      // An unsaved new name goes with the method: nothing asks about it later.
      await drawer.getByLabel("Method name").fill(`${name} draft`);
      await deleteToggle(drawer).click();
      await deleteButton(drawer).click();
      await expect(deletedNotice(page)).toBeVisible();
      await expect(page).toHaveURL(/methodDeleted=1/);
      await expect(page.locator("dialog[open]")).toHaveCount(0);
      await expect(methodRow(page, name)).toHaveCount(0);
      await expect(page.locator(".settings-method-toolbar").getByRole("button", { name: "Add payment method", exact: true })).toBeFocused();
      await expect(deletedNotice(page)).toBeInViewport();
      await shot(page, "3-after-delete");

      await page.goto("/accounts");
      await expect(page.getByText(state.account.name, { exact: true }).first()).toBeVisible();
      assert.deepEqual(prompts, []);
      assert.equal((await api(request, "GET", `/rest/v1/payment_methods?select=id&name=eq.${encodeURIComponent(name)}`)).length, 0);
    });

    test("an unused archived method, from the Settings dialog", async ({ page, request }) => {
      const name = `Archived spare card ${viewport.width}`;
      await addMethod(request, name, { archived: true });
      await page.goto("/accounts");
      const menu = page.getByRole("button", { name: "Account menu", disabled: false });
      await waitForHydration(menu);
      await menu.click();
      await page.getByRole("link", { name: "Settings", exact: true }).click();
      await expect(page.locator(".settings-dialog[open]")).toBeVisible();
      await showArchivedMethods(page);
      const drawer = await openMethod(page, name);
      await expect(drawer.getByText("This payment method is archived.", { exact: false })).toBeVisible();
      await shot(page, "4-unused-archived");
      await deleteToggle(drawer).click();
      await expect(drawer.getByText(`Delete ${name}? It has no transactions.`, { exact: true })).toBeVisible();
      await shot(page, "5-unused-archived-confirm");
      await deleteButton(drawer).click();
      await expect(deletedNotice(page)).toBeVisible();
      await expect(page.locator(".settings-dialog[open]")).toBeVisible();
      await expect(drawer).toBeHidden();
      await expect(methodRow(page, name)).toHaveCount(0);
      await expect(deletedNotice(page)).toBeInViewport();
      await shot(page, "6-after-delete-dialog");
      assert.equal((await api(request, "GET", `/rest/v1/accounts?select=id&id=eq.${state.account.id}`)).length, 1);
    });

    test("a method with a posted or a voided transaction offers no Delete", async ({ page, request }) => {
      const posted = await addMethod(request, `Posted card ${viewport.width}`);
      await post(request, posted);
      const voided = await addMethod(request, `Voided card ${viewport.width}`);
      await api(request, "POST", "/rest/v1/rpc/void_transaction", { p_transaction_id: await post(request, voided), p_reason: "Synthetic duplicate" });
      const old = await addMethod(request, `Old card ${viewport.width}`);
      await post(request, old);
      await archive(request, old);
      await page.goto("/settings");
      for (const method of [posted, voided]) {
        const drawer = await openMethod(page, method.name);
        await expect(drawer.getByRole("button", { name: "Archive this payment method", exact: true })).toBeVisible();
        await expect(deleteToggle(drawer)).toHaveCount(0);
        await shot(page, method === posted ? "7-used-active" : "8-used-voided");
        await page.keyboard.press("Escape");
        await expect(drawer).toBeHidden();
      }
      await showArchivedMethods(page);
      const drawer = await openMethod(page, old.name);
      await expect(drawer.getByRole("button")).toHaveCount(1);
      await shot(page, "9-used-archived");
    });

    test("a transaction added while the confirmation is open: the delete is refused and the method stays", async ({ page, request }) => {
      const name = `Busy card ${viewport.width}`;
      const method = await addMethod(request, name);
      await page.goto("/settings");
      const drawer = await openMethod(page, name);
      await deleteToggle(drawer).click();
      await post(request, method);
      await deleteButton(drawer).click();
      await expect(drawer.getByRole("alert")).toHaveText("This payment method has transactions, so it can’t be deleted.");
      await expect(drawer.getByText("It has no transactions.")).toHaveCount(0);
      await deleteButton(drawer).scrollIntoViewIfNeeded();
      await shot(page, "10-refused");
      await page.reload();
      await expect(methodRow(page, name)).toHaveCount(1);
      await expect(deleteToggle(await openMethod(page, name))).toHaveCount(0);
    });
  });
}
