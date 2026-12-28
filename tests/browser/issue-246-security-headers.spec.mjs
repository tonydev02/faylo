import { expect, test } from "@playwright/test";
import { APP_ORIGIN } from "./constants.mjs";

// Issue #246: security headers on every response, and no page or drawer is broken by the policy. Synthetic owner, no data.
const PAGES = [
  "/", "/accounts", "/accounts?create=account", "/transactions", "/transactions?create=expense", "/transactions?create=income",
  "/transactions/transfer", "/transactions/settlement", "/transactions/adjustment", "/categories", "/categories/defaults", "/categories/setup", "/settings",
];

function recordViolations(page) {
  const violations = [];
  page.on("console", (message) => {
    if (/content security policy/i.test(message.text())) violations.push(message.text());
  });
  return violations;
}

async function hydrated(page) {
  await expect(async () => {
    const attached = await page.evaluate(() => {
      const input = document.querySelector("#header-search-input");
      return Boolean(input) && Object.keys(input).some((key) => key.startsWith("__reactProps"));
    });
    expect(attached).toBe(true);
  }).toPass({ timeout: 60_000 });
}

test("every response carries the security headers, and each page has its own nonce", async ({ request }) => {
  for (const path of ["/login", "/", "/api/auth/session", "/icons/icon-192.png", "/manifest.webmanifest"]) {
    const headers = (await request.get(path, { maxRedirects: 0 })).headers();
    expect(headers["x-frame-options"], path).toBe("DENY");
    expect(headers["x-content-type-options"], path).toBe("nosniff");
    expect(headers["referrer-policy"], path).toBe("same-origin");
    expect(headers["x-robots-tag"], path).toContain("noindex");
    expect(headers["x-powered-by"], path).toBeUndefined();
  }
  const nonces = [];
  for (let visit = 0; visit < 2; visit += 1) {
    const policy = (await request.get("/")).headers()["content-security-policy"] ?? "";
    nonces.push(/'nonce-([^']+)'/.exec(policy)?.[1]);
  }
  expect(nonces[0]).toBeTruthy();
  expect(nonces[1]).toBeTruthy();
  expect(nonces[0]).not.toBe(nonces[1]);
});

// Markup that an attacker could get into a page. It is put into the server's own HTML answer, so the browser's parser reads it
// like any other part of the page, and the page's real policy decides. A script that running code creates is not tested here:
// 'strict-dynamic' allows it on purpose, because the code that creates it already runs.
const INJECTED_MARKUP = `
  <script>window.__ran246.push("inline script")</script>
  <script src="/injected-246.js"></script>
  <script src="https://injected.invalid/injected-246.js"></script>
  <img alt="" src="data:image/png;base64,AAAA" onerror="window.__ran246.push('event handler')">`;

async function openWithInjectedMarkup(browser, { keepPolicy }) {
  const context = await browser.newContext({ baseURL: APP_ORIGIN, storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  await page.addInitScript(() => {
    window.__ran246 = [];
    window.__blocked246 = [];
    window.addEventListener("securitypolicyviolation", (event) => window.__blocked246.push(`${event.effectiveDirective} ${event.blockedURI}`));
  });
  await page.route("**/injected-246.js", (route) => route.fulfill({
    contentType: "text/javascript",
    body: `window.__ran246.push("script file " + new URL(document.currentScript.src).hostname);`,
  }));
  await page.route((url) => url.pathname === "/login", async (route) => {
    if (route.request().resourceType() !== "document") return route.continue();
    const response = await route.fetch();
    const html = await response.text();
    const headers = response.headers();
    delete headers["content-encoding"];
    delete headers["content-length"];
    if (!keepPolicy) delete headers["content-security-policy"];
    const body = html.replace(/<body[^>]*>/, (tag) => `${tag}${INJECTED_MARKUP}`);
    expect(body).not.toBe(html);
    return route.fulfill({ status: response.status(), headers, body });
  });
  await page.goto("/login");
  return { context, page };
}

async function clickJavascriptAddress(page) {
  await page.evaluate(() => {
    const link = document.createElement("a");
    link.href = "javascript:void window.__ran246.push('javascript address')";
    link.textContent = "Synthetic link";
    document.body.append(link);
    link.click();
  });
}

test("control: without the policy, every kind of injected markup runs", async ({ browser }) => {
  const { context, page } = await openWithInjectedMarkup(browser, { keepPolicy: false });
  try {
    await clickJavascriptAddress(page);
    await expect.poll(() => page.evaluate(() => [...window.__ran246].sort())).toEqual([
      "event handler", "inline script", "javascript address", "script file 127.0.0.1", "script file injected.invalid",
    ]);
    expect(await page.evaluate(() => window.__blocked246)).toEqual([]);
  } finally {
    await context.close();
  }
});

test("injected markup does not run, and each attempt is reported", async ({ browser }) => {
  const { context, page } = await openWithInjectedMarkup(browser, { keepPolicy: true });
  const blocked = () => page.evaluate(() => window.__blocked246);
  try {
    await expect.poll(async () => (await blocked()).filter((entry) => entry === "script-src-elem inline").length).toBe(1);
    await expect.poll(blocked).toContain("script-src-attr inline");
    await expect.poll(blocked).toContain(`script-src-elem ${APP_ORIGIN}/injected-246.js`);
    await expect.poll(async () => (await blocked()).some((entry) => entry.startsWith("script-src-elem https://injected.invalid"))).toBe(true);
    await clickJavascriptAddress(page);
    await expect.poll(async () => (await blocked()).filter((entry) => entry === "script-src-elem inline").length).toBe(2);
    expect(await page.evaluate(() => window.__ran246)).toEqual([]);
  } finally {
    await context.close();
  }
});

test("a page cannot send data to, or load an image from, another address", async ({ page }) => {
  await page.addInitScript(() => {
    window.__blocked246 = [];
    window.addEventListener("securitypolicyviolation", (event) => window.__blocked246.push(event.effectiveDirective));
  });
  const violations = recordViolations(page);
  await page.goto("/");
  await hydrated(page);
  await page.evaluate(async () => {
    new Image().src = "https://blocked.invalid/pixel.png";
    await fetch("https://blocked.invalid/data").catch(() => undefined);
  });
  await expect.poll(() => page.evaluate(() => [...new Set(window.__blocked246)].sort())).toEqual(["connect-src", "img-src"]);
  // The console listener of the page tests below sees a violation when there is one.
  expect(violations.length).toBeGreaterThanOrEqual(2);
});

for (const [size, viewport] of [["desktop", { width: 1440, height: 900 }], ["phone", { width: 390, height: 844 }]]) {
  test(`no page or drawer breaks the policy (${size})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const violations = recordViolations(page);
    for (const path of PAGES) {
      await page.goto(path);
      await hydrated(page);
      expect(violations, path).toEqual([]);
    }
  });
}

test("moving between pages without a new document does not break the policy", async ({ page }) => {
  const violations = recordViolations(page);
  await page.goto("/");
  await hydrated(page);
  await page.evaluate(() => { window.__sameDocument246 = true; });
  const sidebar = page.locator("#app-sidebar");
  for (const [name, url] of [["Accounts", /\/accounts$/], ["Transactions", /\/transactions$/], ["Categories", /\/categories/]]) {
    await sidebar.getByRole("link", { name, exact: true }).click();
    await expect(page).toHaveURL(url);
  }
  await page.getByRole("button", { name: "Account menu" }).click();
  await page.locator("#account-menu").getByRole("link", { name: "Settings" }).click();
  await expect(page).toHaveURL(/\/settings$/);
  expect(await page.evaluate(() => window.__sameDocument246 === true)).toBe(true);
  expect(violations).toEqual([]);
});

test("the login page does not break the policy", async ({ browser }) => {
  const context = await browser.newContext({ baseURL: APP_ORIGIN, storageState: { cookies: [], origins: [] } });
  try {
    const page = await context.newPage();
    const violations = recordViolations(page);
    await page.goto("/login");
    await expect(page.getByRole("heading", { name: "Sign in to Faylo" })).toBeVisible();
    await page.waitForLoadState("load");
    expect(violations).toEqual([]);
  } finally {
    await context.close();
  }
});
