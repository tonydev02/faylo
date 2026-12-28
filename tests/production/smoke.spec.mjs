import assert from "node:assert/strict";
import { expect, test } from "@playwright/test";
import { APP_ORIGIN, PRODUCTION, PRODUCTION_SUPABASE_ORIGIN } from "../browser/constants.mjs";
import { freshContext, sessionCookie, waitForReact } from "../browser/session.mjs";
import { tokyoDate } from "../browser/transactions-flow.mjs";
import { settle, watchPage } from "./page-problems.mjs";

// Issue #253: the built app in a real browser, over HTTPS. The policy of a production build is stricter than the dev server's
// (no eval), and cookies are Secure, so the dev-server suite cannot see a fault there. Synthetic owner and data only.
const API = process.env.LOCAL_SUPABASE_URL ?? "";
const KEY = process.env.LOCAL_SUPABASE_PUBLISHABLE_KEY ?? "";
const OWNER_ID = process.env.FAYLO_BROWSER_TEST_OWNER_ID ?? "";
const SIGNED_OUT = { cookies: [], origins: [] };
const SIZES = [["desktop", { width: 1440, height: 900 }], ["phone", { width: 390, height: 844 }]];
const ids = {};

test.describe.configure({ mode: "serial" });

const sessionOf = (cookie) => JSON.parse(Buffer.from(cookie.value.slice("base64-".length), "base64url").toString("utf8"));

test.beforeAll(async () => {
  assert.ok(PRODUCTION, "run this file with: npm run test:browser:production");
  assert.ok(["127.0.0.1", "localhost"].includes(new URL(API).hostname), "fixtures use local Supabase only");
  const { access_token: token } = sessionOf(await sessionCookie());
  const insert = async (table, row) => {
    const response = await fetch(`${API}/rest/v1/${table}`, {
      method: "POST",
      headers: { apikey: KEY, Authorization: `Bearer ${token}`, "Content-Type": "application/json", Prefer: "return=representation" },
      body: JSON.stringify([{ user_id: OWNER_ID, ...row }]),
    });
    assert.ok(response.ok, `${table}: ${response.status}`);
    return (await response.json())[0].id;
  };
  ids.account = await insert("accounts", {
    name: "Synthetic 253 account", account_kind: "bank", currency_code: "JPY", opening_balance: "500000", opening_as_of: tokyoDate(-10), include_in_assets: true,
  });
  await insert("payment_methods", { name: "Synthetic 253 debit", method_kind: "debit_card", linked_account_id: ids.account });
  ids.category = await insert("categories", { kind: "expense", name: "Synthetic 253 food" });
});

test("this run uses the production build, with the production policy", async ({ request }) => {
  const headers = (await request.get("/login")).headers();
  const policy = headers["content-security-policy"] ?? "";
  expect(policy).toMatch(/script-src 'self' 'nonce-[^']+' 'strict-dynamic';/);
  expect(policy).not.toContain("unsafe-eval");
  expect(policy).toContain("upgrade-insecure-requests");
  expect(policy).toContain(`form-action 'self' ${PRODUCTION_SUPABASE_ORIGIN} `);
  expect(headers["strict-transport-security"]).toBe("max-age=63072000");
});

test("control: an inline script without the nonce is blocked, and both sources report it", async ({ browser }) => {
  const context = await browser.newContext({ storageState: SIGNED_OUT });
  try {
    const page = await context.newPage();
    const problems = await watchPage(page);
    await page.route((url) => url.pathname === "/login", async (route) => {
      if (route.request().resourceType() !== "document") return route.continue();
      const response = await route.fetch();
      const html = await response.text();
      const headers = response.headers();
      delete headers["content-encoding"];
      delete headers["content-length"];
      const body = html.replace(/<body[^>]*>/, (tag) => `${tag}<script>window.__ran253 = true</script>`);
      expect(body).not.toBe(html);
      return route.fulfill({ status: response.status(), headers, body });
    });
    await page.goto("/login");
    await expect.poll(() => problems.filter((entry) => entry === "policy: script-src-elem inline").length).toBe(1);
    await expect.poll(() => problems.some((entry) => /^console: .*Content Security Policy/i.test(entry))).toBe(true);
    expect(await page.evaluate(() => window.__ran253)).toBeUndefined();
  } finally {
    await context.close();
  }
});

test("control: eval, which the dev server allows, is blocked and reported; so are page errors and failed requests", async ({ browser }) => {
  const context = await browser.newContext({ storageState: SIGNED_OUT });
  try {
    const page = await context.newPage();
    const problems = await watchPage(page);
    await page.goto("/login");
    await settle(page);
    expect(problems).toEqual([]);
    // In a timer, so that it runs as the page's own code and not as the test tool's.
    const result = await page.evaluate(() => new Promise((resolve) => {
      setTimeout(() => {
        try {
          (0, eval)("1");
          resolve("ran");
        } catch (error) {
          resolve(error.name);
        }
      }, 0);
    }));
    expect(result).toBe("EvalError");
    await expect.poll(() => problems).toContain("policy: script-src eval");
    await page.evaluate(() => { setTimeout(() => { throw new Error("synthetic 253"); }, 0); });
    await expect.poll(() => problems).toContain("page error: synthetic 253");
    await page.evaluate(() => fetch("/nothing-253").then(() => undefined));
    await expect.poll(() => problems).toContain("status 404: /nothing-253");
  } finally {
    await context.close();
  }
});

test("the sign-in button leads to Supabase, and its cookies are protected", async ({ browser }) => {
  const context = await browser.newContext({ storageState: SIGNED_OUT });
  try {
    const page = await context.newPage();
    const problems = await watchPage(page);
    let address = null;
    // A stand-in for the page behind the button: Google cannot be part of a test.
    await page.route((url) => url.origin === PRODUCTION_SUPABASE_ORIGIN, (route) => {
      address = new URL(route.request().url());
      return route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Stand-in</title>" });
    });
    await page.goto("/login");
    await expect(page.getByText("Sign-in isn't available right now")).toHaveCount(0);
    const button = page.getByRole("button", { name: "Continue with Google" });
    await expect(button).toBeEnabled();
    await waitForReact(button);
    await button.click();
    await page.waitForURL((url) => url.origin === PRODUCTION_SUPABASE_ORIGIN);
    expect(address?.pathname).toBe("/auth/v1/authorize");
    expect(address?.searchParams.get("provider")).toBe("google");
    expect(address?.searchParams.get("redirect_to")).toBe(`${APP_ORIGIN}/auth/callback`);
    const cookies = (await context.cookies(APP_ORIGIN)).filter(({ name }) => name === "faylo_auth_return_to" || name.includes("-code-verifier"));
    expect(cookies.length).toBeGreaterThanOrEqual(2);
    for (const cookie of cookies) expect(cookie, cookie.name).toMatchObject({ httpOnly: true, secure: true, sameSite: "Lax" });
    expect(problems).toEqual([]);
  } finally {
    await context.close();
  }
});

test("before scripts load, the sign-in form may still go to Supabase", async ({ browser }) => {
  // The policy's form-action decides here. A wrong address in the build would leave the visitor on the login page.
  const context = await browser.newContext({ storageState: SIGNED_OUT, javaScriptEnabled: false });
  try {
    const page = await context.newPage();
    await page.goto("/login");
    await page.getByRole("button", { name: "Continue with Google" }).click();
    // The local Supabase has no Google provider, so it answers with an error text. Getting there is what counts.
    await page.waitForURL((url) => url.origin === PRODUCTION_SUPABASE_ORIGIN && url.pathname === "/auth/v1/authorize");
  } finally {
    await context.close();
  }
});

test("a sign-in that Google refused returns to the login page of this address", async ({ browser }) => {
  const context = await browser.newContext({ storageState: SIGNED_OUT });
  try {
    const page = await context.newPage();
    const problems = await watchPage(page);
    await page.goto("/auth/callback?error=access_denied");
    await expect(page).toHaveURL(`${APP_ORIGIN}/login?error=callback`);
    await settle(page);
    expect(problems).toEqual([]);
  } finally {
    await context.close();
  }
});

test("the page for an unknown address obeys the policy", async ({ page }) => {
  const problems = await watchPage(page);
  expect((await page.goto("/nothing-253"))?.status()).toBe(404);
  await expect(page.getByText("This page could not be found.")).toBeVisible();
  await settle(page);
  // The 404 itself is wanted here, and the browser logs it. Nothing else may be reported.
  expect(problems.filter((entry) => !/^(?:status 404: \/nothing-253$|console: Failed to load resource: .*\b404\b)/.test(entry))).toEqual([]);
});

test("an expired session is renewed, and the new cookie is protected", async ({ browser }) => {
  const cookie = await sessionCookie();
  const expired = { ...sessionOf(cookie), expires_at: Math.floor(Date.now() / 1000) - 60 };
  const value = `base64-${Buffer.from(JSON.stringify(expired)).toString("base64url")}`;
  const context = await browser.newContext({ storageState: { cookies: [{ ...cookie, value }], origins: [] } });
  try {
    const page = await context.newPage();
    const problems = await watchPage(page);
    await page.goto("/");
    await expect(page.getByRole("region", { name: "Estimated net worth" })).toBeVisible();
    await settle(page);
    expect(problems).toEqual([]);
    expect((await context.request.get("/api/auth/session")).status()).toBe(200);
    // The new session may be split over several cookies.
    const renewed = (await context.cookies(APP_ORIGIN)).filter(({ name }) => name.startsWith(cookie.name));
    expect(renewed.length).toBeGreaterThan(0);
    expect(renewed.map((entry) => entry.value).join("") === value, "the app has written a new session").toBe(false);
    for (const entry of renewed) expect({ httpOnly: entry.httpOnly, secure: entry.secure, sameSite: entry.sameSite }).toEqual({ httpOnly: true, secure: true, sameSite: "Lax" });
  } finally {
    await context.close();
  }
});

for (const [size, viewport] of SIZES) {
  test.describe(size, () => {
    test.use({ viewport });

    test(`an expense is saved through the drawer (${size})`, async ({ page }) => {
      const problems = await watchPage(page);
      const merchant = `Synthetic 253 ${size}`;
      await page.goto("/transactions?create=expense");
      const drawer = page.getByRole("dialog");
      const save = drawer.getByRole("button", { name: "Save transaction", exact: true });
      await expect(save).toBeVisible();
      await waitForReact(save);
      await drawer.getByLabel("Amount", { exact: true }).fill("1200");
      await drawer.getByLabel("Category", { exact: true }).selectOption(ids.category);
      await drawer.getByLabel(/^Merchant or source/).fill(merchant);
      await save.click();
      await expect(page).toHaveURL(/notice=created$/);
      await settle(page);
      await page.goto("/transactions");
      await expect(page.locator(".master-detail-list").getByText(merchant, { exact: true }).first()).toBeVisible();
      await settle(page);
      expect(problems).toEqual([]);
    });

    test(`the charts draw and answer the keyboard (${size})`, async ({ page }) => {
      const problems = await watchPage(page);
      await page.goto("/");
      const cashFlow = page.getByRole("region", { name: "Cash flow" }).getByRole("group", { name: /Daily cash flow/ });
      await expect(cashFlow.locator("svg").first()).toBeVisible();
      const card = page.getByRole("region", { name: "Estimated net worth", exact: true });
      const line = card.getByRole("group", { name: /Estimated net worth balance by day/ });
      await expect(line.locator("svg")).toBeVisible();
      await waitForReact(line);
      await line.focus();
      await page.keyboard.press("ArrowLeft");
      await expect(card.locator('[aria-live="polite"]').filter({ hasText: "¥" })).toBeVisible();
      await settle(page);
      expect(problems).toEqual([]);
    });

    test(`every main page shows its content and becomes interactive without a problem (${size})`, async ({ page }) => {
      const problems = await watchPage(page);
      const drawer = (name) => page.getByRole("dialog").getByRole("heading", { name, exact: true });
      // Each page with something that is there only when its data was read or its drawer is open: a failed read still answers 200.
      for (const [path, content] of [
        ["/", page.getByRole("group", { name: /Estimated net worth balance by day/ })],
        ["/accounts", page.getByText("Synthetic 253 account", { exact: true })],
        [`/accounts?selected=${ids.account}`, drawer("Synthetic 253 account")],
        ["/accounts?create=account", drawer("Add an account")],
        ["/transactions", page.locator(".master-detail-list").getByText(`Synthetic 253 ${size}`, { exact: true })],
        ["/transactions?create=income", drawer("Add income")],
        ["/transactions/transfer", drawer("Transfer between accounts")],
        ["/transactions/settlement", drawer("Settle a credit card")],
        ["/transactions/adjustment", drawer("Adjust account balance")],
        ["/categories", page.getByText("Synthetic 253 food", { exact: true })],
        ["/categories/defaults", page.getByRole("heading", { name: "Expense categories", exact: true })],
        ["/categories/setup", page.getByRole("combobox", { name: "Where Synthetic 253 food goes", exact: true })],
        ["/settings", page.getByText("Synthetic 253 debit", { exact: true })],
      ]) {
        await page.goto(path);
        await expect(content.first(), path).toBeVisible();
        await waitForReact(content.first());
        await settle(page);
        expect(problems, path).toEqual([]);
      }
    });
  });
}

test("Settings opens as a dialog over the page and closes", async ({ page }) => {
  const problems = await watchPage(page);
  await page.goto("/accounts");
  const menuButton = page.getByRole("button", { name: "Account menu", exact: true, disabled: false });
  await waitForReact(menuButton);
  await menuButton.click();
  await page.locator("#account-menu").getByRole("link", { name: "Settings", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Settings", exact: true });
  await expect(dialog).toBeVisible();
  await waitForReact(dialog.getByRole("button", { name: "Edit reporting period", exact: true }));
  await page.getByRole("button", { name: "Close Settings", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(/\/accounts$/);
  await settle(page);
  expect(problems).toEqual([]);
});

test("signing out ends the session", async ({ browser }) => {
  // A session of its own, so the other tests keep theirs.
  const context = await freshContext(browser, { viewport: SIZES[0][1] });
  try {
    const page = await context.newPage();
    const problems = await watchPage(page);
    await page.goto("/");
    const menuButton = page.getByRole("button", { name: "Account menu", exact: true, disabled: false });
    await waitForReact(menuButton);
    await menuButton.click();
    await page.locator("#account-menu").getByRole("button", { name: "Sign out", exact: true }).click();
    await expect(page).toHaveURL(/\/login\?signed-out=1$/);
    expect((await context.cookies(APP_ORIGIN)).filter(({ name }) => name.includes("-auth-token"))).toEqual([]);
    await page.goto("/");
    await expect(page).toHaveURL(/\/login\?error=session$/);
    await settle(page);
    expect(problems).toEqual([]);
  } finally {
    await context.close();
  }
});
