import assert from "node:assert/strict";
import { expect, test } from "@playwright/test";
import { freshContext, psql, waitForReact } from "./session.mjs";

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
