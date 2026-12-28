import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { APP_ORIGIN, TEST_PASSWORD } from "./constants.mjs";
import { authAdmin, freshContext, psql, sessionCookie } from "./session.mjs";

// Issue #246: only the owner gets in. A second signed-in user and a visitor without a session try every page, the session
// address, a server action and the data API. Synthetic data only.
const OWNER_ID = process.env.FAYLO_BROWSER_TEST_OWNER_ID ?? "";
const API = process.env.LOCAL_SUPABASE_URL ?? "";
const KEY = process.env.LOCAL_SUPABASE_PUBLISHABLE_KEY ?? "";
const PRIVATE_NAME = "Synthetic private account 246";
const otherId = randomUUID();
const other = { email: `issue246-other-${otherId}@local.test`, password: TEST_PASSWORD };
let accountId = "";

test.beforeAll(async () => {
  await authAdmin("POST", "/users", { id: otherId, ...other, email_confirm: true });
  accountId = psql(`INSERT INTO public.accounts (user_id, name, account_kind, currency_code, opening_balance, opening_as_of, include_in_assets) VALUES ('${OWNER_ID}', '${PRIVATE_NAME}', 'bank', 'JPY', 246246, current_date - 30, true) RETURNING id`);
});

test.afterAll(async () => {
  psql(`DELETE FROM public.accounts WHERE user_id = '${OWNER_ID}' AND name = '${PRIVATE_NAME}'`);
  await authAdmin("DELETE", `/users/${otherId}`);
});

const pages = () => [
  "/", "/accounts", "/accounts/new", `/accounts/${accountId}`, "/categories", "/categories/defaults", "/categories/setup", "/settings",
  "/transactions", "/transactions/new", "/transactions/transfer", "/transactions/settlement", "/transactions/adjustment", "/transactions/categories",
  `/transactions/${randomUUID()}`, `/transactions/${randomUUID()}/edit`,
];

async function visitor(browser, kind) {
  if (kind === "a signed-in non-owner") return freshContext(browser, {}, other);
  return browser.newContext({ baseURL: APP_ORIGIN, storageState: { cookies: [], origins: [] } });
}

test("the owner sees the private account, so the refusals below mean something", async ({ page }) => {
  await page.goto("/accounts");
  await expect(page.getByText(PRIVATE_NAME).first()).toBeVisible();
});

for (const [kind, error, status, code] of [
  ["a signed-in non-owner", "not-authorized", 403, "forbidden"],
  ["a visitor without a session", "session", 401, "unauthorized"],
]) {
  test(`${kind} is refused on every page`, async ({ browser }) => {
    const context = await visitor(browser, kind);
    try {
      const page = await context.newPage();
      for (const path of pages()) {
        // The raw answer first: a page that streams its frame must not carry private data in it.
        const body = await (await context.request.get(path)).text();
        assert.equal(body.includes(PRIVATE_NAME) || body.includes("246,246") || body.includes("246246"), false, `${path} answers without private data`);
        await page.goto(path);
        await expect(page, path).toHaveURL(new RegExp(`/login\\?error=${error}$`));
      }
      const session = await context.request.get("/api/auth/session");
      expect(session.status()).toBe(status);
      expect(await session.json()).toEqual({ error: code });
    } finally {
      await context.close();
    }
  });
}

test("a server action sent with a non-owner's session saves nothing", async ({ browser }) => {
  const name = `Synthetic refused account ${Date.now()}`;
  const context = await freshContext(browser, { viewport: { width: 1440, height: 900 } });
  try {
    const page = await context.newPage();
    await page.goto("/accounts?create=account");
    const drawer = page.getByRole("dialog");
    await expect(drawer.getByRole("heading", { name: "Add an account", exact: true })).toBeVisible();
    await drawer.getByLabel("Account name", { exact: true }).fill(name);
    await drawer.getByLabel("Account type", { exact: true }).selectOption("bank");
    await drawer.getByLabel("Opening balance (JPY)", { exact: true }).fill("1000");
    await context.addCookies([await sessionCookie(other)]);
    await drawer.getByRole("button", { name: "Create account", exact: true }).click();
    await expect(page).toHaveURL(/\/login\?error=not-authorized$/);
    expect(psql(`SELECT count(*) FROM public.accounts WHERE name = '${name}'`)).toBe("0");
  } finally {
    await context.close();
  }
});

test("the data API gives a non-owner nothing and hides every other schema", async () => {
  const cookie = await sessionCookie(other);
  const { access_token: token } = JSON.parse(Buffer.from(cookie.value.slice("base64-".length), "base64url").toString("utf8"));
  const call = (path, { method = "GET", body, headers = {}, signedIn = true } = {}) => fetch(`${API}/rest/v1/${path}`, {
    method,
    headers: { apikey: KEY, "Content-Type": "application/json", ...(signedIn ? { Authorization: `Bearer ${token}` } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  assert.deepEqual(await (await call("accounts?select=id")).json(), []);
  const own = { user_id: otherId, name: "Synthetic intruder", account_kind: "bank", currency_code: "JPY", opening_balance: "0", opening_as_of: "2026-01-01" };
  assert.equal((await (await call("accounts", { method: "POST", body: own })).json()).code, "42501");
  assert.equal((await (await call("rpc/list_transactions", { method: "POST", body: {} })).json()).code, "42501");
  assert.equal((await (await call("accounts?select=id", { signedIn: false })).json()).code, "42501");
  assert.equal((await (await call("rpc/list_transactions", { method: "POST", body: {}, signedIn: false })).json()).code, "42501");
  for (const schema of ["private", "storage", "graphql_public", "auth"]) {
    assert.equal((await call("objects?select=id", { headers: { "Accept-Profile": schema } })).status, 406, `${schema} is not exposed`);
  }
});
