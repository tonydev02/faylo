import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { TEST_PASSWORD } from "./constants.mjs";
import { authAdmin, freshContext, psql, sessionCookie, waitForReact } from "./session.mjs";

// Issue #206: Settings gaps from the function audit of #157 (F1, F10, F16, F28, F37, F38, F48) and two guard issues. Synthetic data only.
const OWNER_ID = process.env.FAYLO_BROWSER_TEST_OWNER_ID ?? "";
const PERIOD_PROMPT = "Discard your unsaved reporting period change and continue?";
const METHOD_PROMPT = "Discard your unsaved payment-method changes and continue?";

const section = (page) => page.locator("#transactions");
const methodRow = (page, name) => section(page).locator(".settings-method-row").filter({ hasText: name });
const drawerNamed = (page, name) => page.getByRole("dialog", { name, exact: true });
const editPeriod = (page) => page.getByRole("button", { name: "Edit reporting period", exact: true });

// A credit card needs no linked account (credit_cards_are_not_linked_accounts).
function seedCard(name) {
  return psql(`INSERT INTO public.payment_methods (user_id, name, method_kind) VALUES ('${OWNER_ID}', '${name}', 'credit_card') RETURNING id`);
}

test.use({ viewport: { width: 1440, height: 900 } });

async function openSettings(page) {
  await page.goto("/settings");
  await waitForReact(editPeriod(page));
}

// Records every prompt and answers it as answer.accept says.
function recordPrompts(page) {
  const prompts = { messages: [], accept: false };
  page.on("dialog", (dialog) => {
    prompts.messages.push(dialog.message());
    void (prompts.accept ? dialog.accept() : dialog.dismiss());
  });
  return prompts;
}

// Fixed answers from the proxy (5.1) and the list_transactions default of the proxy: each test starts with the defaults.
async function control(request, data = {}) {
  const response = await request.post(`${process.env.FAYLO_BROWSER_PROXY_URL}/__control`, { data: { fail: [], respond: {}, listTransactions: "ok", ...data } });
  expect(response.ok()).toBe(true);
}

test.beforeEach(async ({ request }) => {
  await control(request);
});

test("latent 1: a reporting period draft given up at Sign out does not ask again on the login page", async ({ browser }) => {
  const context = await freshContext(browser, { viewport: { width: 1440, height: 900 } });
  try {
    const page = await context.newPage();
    await openSettings(page);
    await editPeriod(page).click();
    await page.locator("#period-start-day").selectOption("17");
    const prompts = recordPrompts(page);
    prompts.accept = true;
    await page.evaluate(() => { window.__sameDocument206 = true; });
    await page.locator(".settings-signout").click();
    await expect(page).toHaveURL(/\/login\?signed-out=1$/);
    expect(prompts.messages).toEqual([PERIOD_PROMPT]);
    // The redirect keeps the document, so the module's list of drafts is still the same one.
    expect(await page.evaluate(() => window.__sameDocument206 === true)).toBe(true);
    prompts.messages.length = 0;
    prompts.accept = false;
    await page.evaluate(() => window.history.back());
    await expect.poll(() => prompts.messages.length > 0 || !/signed-out=1/.test(page.url())).toBe(true);
    expect(prompts.messages).toEqual([]);
    await expect(page).not.toHaveURL(/signed-out=1/);
    expect(prompts.messages).toEqual([]);
  } finally {
    await context.close();
  }
});

test("latent 1: leaving Settings by a route no guard covers ends the draft; Back does not ask and shows the saved day", async ({ page }) => {
  await openSettings(page);
  const saved = await page.locator("#period-start-day").inputValue();
  assert.notEqual(saved, "17");
  await editPeriod(page).click();
  await page.locator("#period-start-day").selectOption("17");
  const prompts = recordPrompts(page);
  // A router push with no guarded link, as a redirect does.
  await page.evaluate(() => window.next.router.push("/accounts"));
  await expect(page).toHaveURL(/\/accounts$/);
  await expect(page.getByRole("heading", { level: 1, name: "Accounts", exact: true })).toBeVisible();
  await page.evaluate(() => window.history.back());
  await expect.poll(() => prompts.messages.length > 0 || /\/settings$/.test(page.url())).toBe(true);
  expect(prompts.messages).toEqual([]);
  await expect(page).toHaveURL(/\/settings$/);
  await waitForReact(editPeriod(page));
  await expect(page.locator("#period-start-day")).toHaveValue(saved);
  expect(prompts.messages).toEqual([]);
});

// The drawers are modal, so Sign out cannot be pressed while one is open. The form is submitted directly to test the check itself.
test("F48 and latent 2: Sign out asks when a payment-method drawer holds unsaved text, and not once the text is back", async ({ browser }) => {
  const name = `Synthetic guard card ${Date.now()}`;
  seedCard(name);
  const context = await freshContext(browser, { viewport: { width: 1440, height: 900 } });
  try {
    const page = await context.newPage();
    const submitSignOut = () => page.evaluate(() => document.querySelector(".settings-signout").form.requestSubmit()).catch(() => undefined);
    async function expectAsks() {
      const prompt = page.waitForEvent("dialog", { timeout: 10_000 });
      const submitted = submitSignOut();
      const dialog = await prompt;
      expect(dialog.message()).toBe(METHOD_PROMPT);
      await dialog.dismiss();
      await submitted;
      await expect(page).toHaveURL(/\/settings$/);
    }
    await openSettings(page);
    await section(page).getByRole("button", { name: "Add payment method", exact: true }).first().click();
    const add = drawerNamed(page, "Add payment method");
    await add.getByLabel("Method name").fill("Unsaved wallet");
    await expectAsks();
    await expect(add.getByLabel("Method name")).toHaveValue("Unsaved wallet");
    const closed = page.waitForEvent("dialog");
    const cancel = add.getByRole("button", { name: "Cancel", exact: true }).click();
    await (await closed).accept();
    await cancel;
    await expect(add).toBeHidden();

    await methodRow(page, name).click();
    const rename = drawerNamed(page, name);
    await rename.getByLabel("Method name").fill(`${name} changed`);
    await expectAsks();
    await expect(rename.getByLabel("Method name")).toHaveValue(`${name} changed`);

    // Typed back to the saved name: nothing is unsaved, so the sign-out goes through without a question.
    await rename.getByLabel("Method name").fill(name);
    const prompts = recordPrompts(page);
    await submitSignOut();
    await expect(page).toHaveURL(/\/login\?signed-out=1$/);
    expect(prompts.messages).toEqual([]);
  } finally {
    await context.close();
  }
});

test("F1: a signed-in user who is not the owner is refused, on the page and in a Settings action", async ({ browser }) => {
  const otherId = randomUUID();
  const other = { email: `issue206-other-${otherId}@local.test`, password: TEST_PASSWORD };
  const name = `Synthetic refused card ${Date.now()}`;
  await authAdmin("POST", "/users", { id: otherId, ...other, email_confirm: true });
  let stranger;
  let owner;
  try {
    stranger = await freshContext(browser, {}, other);
    owner = await freshContext(browser, { viewport: { width: 1440, height: 900 } });
    const refused = await stranger.newPage();
    await refused.goto("/settings");
    await expect(refused).toHaveURL(/\/login\?error=not-authorized$/);
    await expect(refused.locator(".settings-page")).toHaveCount(0);

    // The page was opened by the owner; the action is sent with the other user's session.
    const page = await owner.newPage();
    await openSettings(page);
    await section(page).getByRole("button", { name: "Add payment method", exact: true }).first().click();
    const drawer = drawerNamed(page, "Add payment method");
    await drawer.getByLabel("Method type").selectOption("credit_card");
    await drawer.getByLabel("Method name").fill(name);
    await owner.addCookies([await sessionCookie(other)]);
    await drawer.getByRole("button", { name: "Add payment method", exact: true }).click();
    await expect(page).toHaveURL(/\/login\?error=not-authorized$/);
    expect(psql(`SELECT count(*) FROM public.payment_methods WHERE name = '${name}'`)).toBe("0");
  } finally {
    await stranger?.close();
    await owner?.close();
    await authAdmin("DELETE", `/users/${otherId}`);
  }
});

test("F10: the time zone is the saved one, and Asia/Tokyo when none is saved, it is unknown, or it cannot be read", async ({ page, request }) => {
  const zone = page.locator("#general .settings-readonly-list dd").nth(1);
  const clear = () => psql(`DELETE FROM public.user_preferences WHERE user_id = '${OWNER_ID}'`);
  clear();
  try {
    await page.goto("/settings");
    await expect(zone).toHaveText("Asia/Tokyo");
    psql(`INSERT INTO public.user_preferences (user_id, timezone) VALUES ('${OWNER_ID}', 'Europe/Paris')`);
    await page.goto("/settings");
    await expect(zone).toHaveText("Europe/Paris");
    psql(`UPDATE public.user_preferences SET timezone = 'Synthetic/Nowhere' WHERE user_id = '${OWNER_ID}'`);
    await page.goto("/settings");
    await expect(zone).toHaveText("Asia/Tokyo");
    psql(`UPDATE public.user_preferences SET timezone = 'Europe/Paris' WHERE user_id = '${OWNER_ID}'`);
    await control(request, { fail: ["/rest/v1/user_preferences"] });
    await page.goto("/settings");
    await expect(zone).toHaveText("Asia/Tokyo");
  } finally {
    await control(request);
    clear();
  }
});

test("F16: the missing holiday note shows only for the business-day choice, one line per year", async ({ page, request }) => {
  const note = (year) => `Holiday data missing for ${year}. Until it is added, only weekends and Dec 31, Jan 2 and Jan 3 move the start day.`;
  const lines = page.locator("#period-holiday-notes [role='status']");
  const keep = page.getByRole("radio", { name: "Keep the start day" });
  const move = page.getByRole("radio", { name: "Move to the previous business day" });
  try {
    await control(request, { respond: { "/rest/v1/rpc/holiday_data_missing_years": [2031, 2032] } });
    await openSettings(page);
    await editPeriod(page).click();
    await expect(keep).toBeChecked();
    await expect(lines).toHaveCount(0);
    await move.check();
    await expect(lines).toHaveText([note(2031), note(2032)]);
    await expect(lines.first()).toBeVisible();
    await expect(move).toHaveAttribute("aria-describedby", "period-shift-hint period-holiday-notes");
    await keep.check();
    await expect(lines).toHaveCount(0);
    await expect(move).toHaveAttribute("aria-describedby", "period-shift-hint");

    await control(request, { respond: { "/rest/v1/rpc/holiday_data_missing_years": [] } });
    await openSettings(page);
    await editPeriod(page).click();
    await move.check();
    await expect(lines).toHaveCount(0);
  } finally {
    await control(request);
  }
});

test("F28: the method types are listed in order, and an Other funded method is saved with its account", async ({ page }) => {
  const account = `Synthetic checking ${Date.now()}`;
  const name = `Synthetic other ${Date.now()}`;
  psql(`INSERT INTO public.accounts (user_id, name, account_kind, currency_code, opening_balance, opening_as_of) VALUES ('${OWNER_ID}', '${account}', 'bank', 'JPY', 0, '2026-01-01')`);
  await openSettings(page);
  await section(page).getByRole("button", { name: "Add payment method", exact: true }).first().click();
  const drawer = drawerNamed(page, "Add payment method");
  const type = drawer.getByLabel("Method type");
  await expect(type.locator("option")).toHaveText(["Cash", "Debit card", "Credit card", "Bank transfer", "Other funded method"]);
  await type.selectOption({ label: "Other funded method" });
  await expect(type).toHaveValue("other");
  // It is a funded type: the account is needed.
  await expect(drawer.getByLabel("Linked bank or cash account")).toBeEnabled();
  await drawer.getByLabel("Method name").fill(name);
  await drawer.getByRole("button", { name: "Add payment method", exact: true }).click();
  await expect(drawer.getByRole("alert").filter({ hasText: "Link this method to an active bank or cash account." })).toBeVisible();
  await drawer.getByLabel("Linked bank or cash account").selectOption({ label: `${account} · JPY` });
  await drawer.getByRole("button", { name: "Add payment method", exact: true }).click();
  await expect(page).toHaveURL(/methodCreated=1/);
  await expect(methodRow(page, name)).toContainText(`Other · ${account}`);
  expect(psql(`SELECT method_kind FROM public.payment_methods WHERE user_id = '${OWNER_ID}' AND name = '${name}'`)).toBe("other");
});

const GONE = "This payment method is archived or unavailable.";
const NOT_FOUND = "This payment method could not be found.";
// React writes the hidden methodId again on every render, so it is changed last, directly before the submit.
const useMethodId = (form, id) => form.locator('input[name="methodId"]').evaluate((input, value) => { input.value = value; }, id);
const storedMethod = (id) => psql(`SELECT name, archived_at FROM public.payment_methods WHERE id = '${id}'`);

test("F37: a rename of an unknown, an invalid or an already archived method is refused and changes nothing", async ({ page }) => {
  const name = `Synthetic rename card ${Date.now()}`;
  const id = seedCard(name);
  await openSettings(page);
  await methodRow(page, name).click();
  const drawer = drawerNamed(page, name);
  const form = drawer.locator('form[data-draft-key^="rename:"]');
  const submit = form.getByRole("button", { name: "Rename", exact: true });
  const message = form.locator(".account-form-message");
  await form.getByLabel("Method name").fill(`${name} new`);
  await useMethodId(form, "not-an-id");
  await submit.click();
  await expect(message).toHaveText(NOT_FOUND);
  await expect(form.getByLabel("Method name")).toHaveValue(`${name} new`);
  await useMethodId(form, randomUUID());
  await submit.click();
  await expect(message).toHaveText(GONE);
  expect(storedMethod(id)).toBe(`${name}|`);

  // Archived elsewhere while the drawer is open: refused, and the name stays.
  psql(`UPDATE public.payment_methods SET archived_at = now() WHERE id = '${id}'`);
  const archived = storedMethod(id);
  await form.getByLabel("Method name").fill(`${name} late`);
  // React has written the real id back.
  await expect(form.locator('input[name="methodId"]')).toHaveValue(id);
  const answered = page.waitForResponse((response) => response.request().method() === "POST" && new URL(response.url()).pathname === "/settings");
  await submit.click();
  await answered;
  await expect(submit).toBeEnabled();
  await expect(message).toHaveText(GONE);
  expect(storedMethod(id)).toBe(archived);
  await expect(page).toHaveURL(/\/settings$/);
});

test("F38: an archive of an unknown, an invalid or an already archived method is refused and changes nothing", async ({ page }) => {
  const name = `Synthetic archive card ${Date.now()}`;
  const id = seedCard(name);
  await openSettings(page);
  await methodRow(page, name).click();
  const drawer = drawerNamed(page, name);
  await drawer.getByRole("button", { name: "Archive this payment method", exact: true }).click();
  const form = drawer.locator('form[data-draft-key^="archive:"]');
  const submit = form.getByRole("button", { name: "Archive payment method", exact: true });
  const message = form.locator(".account-form-message");
  await form.getByRole("checkbox").check();
  await useMethodId(form, "not-an-id");
  await submit.click();
  await expect(message).toHaveText(NOT_FOUND);
  await expect(form.getByRole("checkbox")).toBeChecked();
  await useMethodId(form, randomUUID());
  await submit.click();
  await expect(message).toHaveText(GONE);
  expect(storedMethod(id)).toBe(`${name}|`);

  // Archived elsewhere while the drawer is open: refused, and the first archive date stays.
  psql(`UPDATE public.payment_methods SET archived_at = '2026-01-02T00:00:00Z' WHERE id = '${id}'`);
  const archived = storedMethod(id);
  await expect(form.locator('input[name="methodId"]')).toHaveValue(id);
  await expect(form.getByRole("checkbox")).toBeChecked();
  const answered = page.waitForResponse((response) => response.request().method() === "POST" && new URL(response.url()).pathname === "/settings");
  await submit.click();
  await answered;
  await expect(submit).toBeEnabled();
  await expect(message).toHaveText(GONE);
  expect(storedMethod(id)).toBe(archived);
  await expect(page).toHaveURL(/\/settings$/);
});

test("latent 2: Sign out does not ask after a payment method was saved", async ({ browser }) => {
  const name = `Synthetic saved card ${Date.now()}`;
  const context = await freshContext(browser, { viewport: { width: 1440, height: 900 } });
  try {
    const page = await context.newPage();
    await openSettings(page);
    await section(page).getByRole("button", { name: "Add payment method", exact: true }).first().click();
    const add = drawerNamed(page, "Add payment method");
    await add.getByLabel("Method type").selectOption("credit_card");
    await add.getByLabel("Method name").fill(name);
    await add.getByRole("button", { name: "Add payment method", exact: true }).click();
    await expect(page).toHaveURL(/methodCreated=1/);
    await expect(add).toBeHidden();
    await expect(methodRow(page, name)).toBeVisible();
    const prompts = recordPrompts(page);
    await page.locator(".settings-signout").click();
    await expect(page).toHaveURL(/\/login\?signed-out=1$/);
    expect(prompts.messages).toEqual([]);
  } finally {
    await context.close();
  }
});
