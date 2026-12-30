import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { AUTH_STATE_PATH } from "./constants.mjs";
import { waitForHydration } from "./hydration.mjs";

// #161: the Transactions list shows 10 rows per page with a centred numbered pager. The owner's synthetic fixture (created
// through the API, local Supabase only): 117 rows this month (12 pages, the last with 7), 24 of them matching "Bento";
// 15 rows last month (two pages); 4 rows two months back (one page). Screenshots go to the local notes folder.
const SUPABASE_URL = process.env.LOCAL_SUPABASE_URL ?? "";
const PUBLISHABLE_KEY = process.env.LOCAL_SUPABASE_PUBLISHABLE_KEY ?? "";
const OWNER_ID = process.env.FAYLO_BROWSER_TEST_OWNER_ID ?? "";
const SHOTS = path.join(os.homedir(), ".cache", "faylo-redesign-notes", "161-shots");
const DESKTOP = { width: 1440, height: 900 };
const WIDE = { width: 1920, height: 1000 };
const PHONE = { width: 390, height: 844 };
// Faylo tokens: mint focus ring (#80c7a2), canvas and raised surfaces.
const MINT_RING = "rgb(128, 199, 162)";
const INK = "rgb(241, 243, 242)";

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

const pad = (value, length = 2) => String(value).padStart(length, "0");

async function apiJson(request, pathName, token, body) {
  const response = await request.fetch(`${SUPABASE_URL}${pathName}`, {
    method: "POST",
    headers: {
      apikey: PUBLISHABLE_KEY,
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Prefer: "return=representation",
    },
    data: body,
  });
  const text = await response.text();
  const value = text.length > 0 ? JSON.parse(text) : null;
  if (!response.ok()) throw new Error(`${pathName} failed (${response.status()}): ${JSON.stringify(value)}`);
  return value;
}

const state = {};
const pager = (page) => page.getByRole("navigation", { name: "Transaction history pages" });
const rows = (page) => page.locator(".tx-row");
const countLine = (page) => page.locator(".tx-count");
// The pager's direct children in order: a page number ("Page 2"), a gap ("…") or the current page ("Page 6"). Waits for
// the pager to render, so a read during a load is never mistaken for a missing pager.
// A gap is a list item holding the ellipsis mark (its screen-reader text is "pages skipped"), shown here as "…".
async function pagerItems(page) {
  await expect.poll(() => pager(page).locator(".tx-pager-pages > li").count()).toBeGreaterThan(0);
  return pager(page).locator(".tx-pager-pages > li").evaluateAll((items) => items.map((item) => (item.querySelector(".tx-pager-gap") ? "…" : item.textContent.trim())));
}
// A disabled Previous or Next: a plain span, so its accessible text is its visible label plus the hidden reason.
async function settle(page) {
  // #173: a loading route shows a placeholder top bar until the page arrives; wait until only the real one is left.
  await expect(page.locator("header.app-header")).toHaveCount(1);
  await expect(page.locator("header.app-header")).toBeVisible();
  await page.waitForLoadState("networkidle");
  await page.evaluate(() => document.fonts.ready);
}
const disabledStep = (page, name) => pager(page).locator(".tx-pager-step.is-disabled").filter({ hasText: name });

test.describe.configure({ mode: "serial" });

test("the synthetic paging fixture is created through the API", async ({ request }) => {
  assert.ok(new URL(SUPABASE_URL).hostname === "127.0.0.1" || new URL(SUPABASE_URL).hostname === "localhost", "browser fixtures must use local Supabase only");
  assert.ok(PUBLISHABLE_KEY.length > 0 && OWNER_ID.length > 0);
  const authState = JSON.parse(await readFile(path.resolve(process.cwd(), AUTH_STATE_PATH), "utf8"));
  const cookie = authState.cookies.find((item) => item.value.startsWith("base64-"));
  assert.ok(cookie, "the local synthetic owner session must exist");
  const session = JSON.parse(Buffer.from(cookie.value.slice("base64-".length), "base64url").toString("utf8"));
  assert.equal(session.user.id, OWNER_ID);
  const token = session.access_token;

  const today = tokyoToday();
  const monthStart = `${today.slice(0, 7)}-01`;
  const dayOfMonth = Number(today.slice(8, 10));
  state.thisMonth = today.slice(0, 7);
  state.lastMonth = shiftMonthStart(monthStart, -1).slice(0, 7);
  state.earlier = shiftMonthStart(monthStart, -2).slice(0, 7);

  const [main] = await apiJson(request, "/rest/v1/accounts", token, [
    { user_id: OWNER_ID, name: "Main account", account_kind: "bank", currency_code: "JPY", opening_balance: "500000", opening_as_of: shiftMonthStart(monthStart, -6) },
  ]);
  const [everyday] = await apiJson(request, "/rest/v1/payment_methods", token, [
    { user_id: OWNER_ID, name: "Everyday", method_kind: "debit_card", linked_account_id: main.id },
  ]);
  const categoryRows = await apiJson(request, "/rest/v1/categories", token, [
    { user_id: OWNER_ID, kind: "expense", name: "Groceries", icon: "basket" },
    { user_id: OWNER_ID, kind: "expense", name: "Dining out", icon: "fork" },
  ]);
  const groceries = categoryRows.find((row) => row.name === "Groceries").id;
  const dining = categoryRows.find((row) => row.name === "Dining out").id;

  const expense = (date, merchant, amount, category) => apiJson(request, "/rest/v1/rpc/post_transaction", token, {
    p_idempotency_key: randomUUID(),
    p_transaction_kind: "expense",
    p_occurred_on: date,
    p_amount: amount,
    p_currency_code: "JPY",
    p_category_id: category,
    p_payment_method_id: everyday.id,
    p_entries: [{ account_id: main.id, amount: `-${amount}`, currency_code: "JPY" }],
    p_source: "manual",
    p_merchant: merchant,
    p_note: null,
    p_adjustment_reason: null,
    p_occurred_at: null,
  });

  // This month: days 1 to today only (no row after today), every fifth merchant "Bento lunch" (24 rows).
  for (let index = 0; index < 117; index += 1) {
    const date = `${state.thisMonth}-${pad(1 + (index % dayOfMonth))}`;
    const bento = index % 5 === 0;
    await expense(date, bento ? `Bento lunch ${pad(index + 1, 3)}` : `Konbini ${pad(index + 1, 3)}`, String(100 + index), bento ? dining : groceries);
  }
  for (let index = 0; index < 15; index += 1) {
    await expense(`${state.lastMonth}-${pad(1 + index)}`, `Last month ${pad(index + 1, 3)}`, String(200 + index), groceries);
  }
  for (let index = 0; index < 4; index += 1) {
    await expense(`${state.earlier}-${pad(1 + index)}`, `Earlier ${index + 1}`, String(300 + index), groceries);
  }
});

test.describe("Transactions pager at 1440x900", () => {
  test.use({ viewport: DESKTOP });

  test("10 rows per page, the count line, and the numbered pager with a disabled Previous", async ({ page }) => {
    await page.goto(`/transactions?period=${state.thisMonth}`);
    await expect(rows(page)).toHaveCount(10);
    await expect(countLine(page)).toHaveText("Showing 1–10 of 117 transactions");
    expect(await pagerItems(page)).toEqual(["Page 1", "Page 2", "…", "Page 12"]);
    await expect(pager(page).locator('[aria-current="page"]')).toHaveText("Page 1");
    await expect(disabledStep(page, "Previous")).toHaveText("Previous page, unavailable: this is the first page");
    await expect(disabledStep(page, "Previous")).not.toHaveAttribute("aria-disabled");
    await expect(pager(page).getByRole("link", { name: "Next page" })).toBeVisible();
    await expect(pager(page).getByRole("link", { name: "Previous" })).toHaveCount(0);
    await expect(pager(page).locator("li:has(.tx-pager-gap)")).toContainText("pages skipped");
    await expect(pager(page).locator(".tx-pager-gap")).toHaveText("⋯");
    await expect(page.getByRole("region", { name: "Transactions by date" })).toBeVisible();
  });

  test("a middle page of many shows both ellipses, with a neighbour each side", async ({ page }) => {
    await page.goto(`/transactions?period=${state.thisMonth}&page=6`);
    await expect(rows(page)).toHaveCount(10);
    await expect(countLine(page)).toHaveText("Showing 51–60 of 117 transactions");
    expect(await pagerItems(page)).toEqual(["Page 1", "…", "Page 5", "Page 6", "Page 7", "…", "Page 12"]);
    await expect(pager(page).locator('[aria-current="page"]')).toHaveText("Page 6");
    await expect(pager(page).getByRole("link", { name: "Previous" })).toBeVisible();
    await expect(pager(page).getByRole("link", { name: "Next" })).toBeVisible();
  });

  test("the last page shows the last seven rows and a disabled Next", async ({ page }) => {
    await page.goto(`/transactions?period=${state.thisMonth}&page=12`);
    await expect(rows(page)).toHaveCount(7);
    await expect(countLine(page)).toHaveText("Showing 111–117 of 117 transactions");
    expect(await pagerItems(page)).toEqual(["Page 1", "…", "Page 11", "Page 12"]);
    await expect(disabledStep(page, "Next")).toHaveText("Next page, unavailable: this is the last page");
    await expect(disabledStep(page, "Next")).not.toHaveAttribute("aria-disabled");
    await expect(pager(page).getByRole("link", { name: "Next" })).toHaveCount(0);
  });

  test("a page past the last one shows the last page, and a page that is not a positive whole number shows the first", async ({ page }) => {
    await page.goto(`/transactions?period=${state.thisMonth}&page=99`);
    await expect(rows(page)).toHaveCount(7);
    await expect(countLine(page)).toHaveText("Showing 111–117 of 117 transactions");
    await expect(pager(page).locator('[aria-current="page"]')).toHaveText("Page 12");
    for (const invalid of ["abc", "0", "2.5"]) {
      await page.goto(`/transactions?period=${state.thisMonth}&page=${invalid}`);
      await expect(rows(page)).toHaveCount(10);
      await expect(pager(page).locator('[aria-current="page"]')).toHaveText("Page 1");
    }
  });

  test("pages keep the search and the period range in their links; page one has no page parameter", async ({ page }) => {
    await page.goto(`/transactions?period=${state.thisMonth}&q=Bento`);
    await expect(rows(page)).toHaveCount(10);
    await expect(countLine(page)).toHaveText("Showing 1–10 of 24 transactions");
    expect(await pagerItems(page)).toEqual(["Page 1", "Page 2", "Page 3"]);
    await pager(page).getByRole("link", { name: "Page 2" }).click();
    await expect(countLine(page)).toHaveText("Showing 11–20 of 24 transactions");
    const second = new URL(page.url()).searchParams;
    expect(second.get("q")).toBe("Bento");
    expect(second.get("page")).toBe("2");
    expect(second.get("from")).toBe(`${state.thisMonth}-01`);
    expect(second.get("to")).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    await expect(page.locator("#header-search-input")).toHaveValue("Bento");
    await pager(page).getByRole("link", { name: "Page 1" }).click();
    await expect(countLine(page)).toHaveText("Showing 1–10 of 24 transactions");
    expect(new URL(page.url()).searchParams.get("q")).toBe("Bento");
    expect(new URL(page.url()).searchParams.has("page")).toBe(false);
  });

  test("a single page has no pager", async ({ page }) => {
    await page.goto(`/transactions?period=${state.earlier}`);
    await expect(rows(page)).toHaveCount(4);
    await expect(countLine(page)).toHaveText("4 transactions");
    await expect(pager(page)).toHaveCount(0);
  });

  test("exactly two pages: both numbers, Next enabled, Previous disabled on page one", async ({ page }) => {
    await page.goto(`/transactions?period=${state.lastMonth}`);
    await expect(rows(page)).toHaveCount(10);
    await expect(countLine(page)).toHaveText("Showing 1–10 of 15 transactions");
    expect(await pagerItems(page)).toEqual(["Page 1", "Page 2"]);
    await expect(disabledStep(page, "Previous")).toHaveText("Previous page, unavailable: this is the first page");
    await expect(pager(page).getByRole("link", { name: "Next page" })).toBeVisible();
  });

  test("keyboard: Tab moves between the numbers and Next, the focus ring is mint, and a page change moves focus to the top of the list", async ({ page }) => {
    await page.goto(`/transactions?period=${state.thisMonth}&page=6`);
    await waitForHydration(pager(page).getByRole("link", { name: "Page 5" }));
    await pager(page).getByRole("link", { name: "Page 5" }).focus();
    await page.keyboard.press("Tab");
    await expect(pager(page).getByRole("link", { name: "Page 7" })).toBeFocused();
    const ring = await page.evaluate(() => {
      const style = getComputedStyle(document.activeElement);
      return { style: style.outlineStyle, width: style.outlineWidth, color: style.outlineColor };
    });
    expect(ring).toEqual({ style: "solid", width: "2px", color: MINT_RING });
    await page.keyboard.press("Tab");
    await expect(pager(page).getByRole("link", { name: "Page 12" })).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(pager(page).getByRole("link", { name: "Next" })).toBeFocused();
    await pager(page).getByRole("link", { name: "Page 7" }).focus();
    await page.keyboard.press("Enter");
    await expect(countLine(page)).toHaveText("Showing 61–70 of 117 transactions");
    await expect(rows(page).first()).toBeFocused();
  });

  test("closing a transaction returns to the same page", async ({ page }) => {
    await page.goto(`/transactions?period=${state.thisMonth}&page=3`);
    await expect(countLine(page)).toHaveText("Showing 21–30 of 117 transactions");
    await rows(page).first().click();
    await expect(page).toHaveURL((url) => url.searchParams.has("selected"));
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await expect(page).not.toHaveURL((url) => url.searchParams.has("selected"));
    await expect(pager(page).locator('[aria-current="page"]')).toHaveText("Page 3");
    await expect(countLine(page)).toHaveText("Showing 21–30 of 117 transactions");
  });

  test("hierarchy: Previous and Next are mint with no underline at rest; the current page is the only filled chip; hover changes a number's text colour only", async ({ page }) => {
    await page.goto(`/transactions?period=${state.thisMonth}&page=6`);
    await expect(rows(page)).toHaveCount(10);
    await expect(pager(page).getByRole("link", { name: "Next page" })).toHaveCSS("text-decoration-line", "none");
    await expect(pager(page).getByRole("link", { name: "Next page" })).toHaveCSS("color", MINT_RING);
    const current = pager(page).locator('[aria-current="page"]');
    await expect(current).toHaveCSS("color", INK);
    await expect(current).toHaveCSS("font-weight", "600");
    await expect(current).toHaveCSS("background-color", "rgb(27, 52, 41)");
    await expect(current).toHaveCSS("box-shadow", /rgb\(65, 132, 105\)/);
    const seven = pager(page).getByRole("link", { name: "Page 7" });
    await expect(seven).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await seven.hover();
    await expect(seven).toHaveCSS("color", INK);
    await expect(seven).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
    await expect(seven).toHaveCSS("box-shadow", "none");
  });

  test("step links carry rel prev and next; the pager sits 16px under the list; the ellipsis is centred on the numbers", async ({ page }) => {
    await page.goto(`/transactions?period=${state.thisMonth}&page=6`);
    await expect(rows(page)).toHaveCount(10);
    await expect(pager(page).getByRole("link", { name: "Previous page" })).toHaveAttribute("rel", "prev");
    await expect(pager(page).getByRole("link", { name: "Next page" })).toHaveAttribute("rel", "next");
    const card = await page.locator(".tx-list-card").boundingBox();
    // The nav's box includes its top padding, so the gap is measured from the top of its 44px controls.
    const number = await pager(page).getByRole("link", { name: "Page 5" }).boundingBox();
    assert.ok(Math.abs(number.y - (card.y + card.height) - 16) < 0.5, `gap below the list is ${number.y - (card.y + card.height)}px`);
    const mark = await pager(page).locator(".tx-pager-gap").first().boundingBox();
    assert.ok(Math.abs(mark.y + mark.height / 2 - (number.y + number.height / 2)) <= 2, "the ellipsis is not centred on the numerals");
  });

  test("a page change shows a busy state on the clicked control and on the list until the new page arrives", async ({ page }) => {
    // Hold the server's answer for page four so the pending state is on screen. Registered before the load so a prefetch is held too.
    await page.route((url) => url.pathname === "/transactions" && url.searchParams.get("page") === "4", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1500));
      await route.continue();
    });
    await page.goto(`/transactions?period=${state.thisMonth}&page=3`);
    await expect(rows(page)).toHaveCount(10);
    const card = page.locator(".tx-list-card");
    await expect(card).not.toHaveAttribute("aria-busy");
    const fourth = pager(page).getByRole("link", { name: "Page 4" });
    await waitForHydration(fourth);
    await fourth.click();
    await expect(card).toHaveAttribute("aria-busy", "true");
    await expect(fourth.locator(".tx-pager-busy")).toHaveClass(/is-pending/);
    await expect(countLine(page)).toHaveText("Showing 31–40 of 117 transactions");
    await expect(card).not.toHaveAttribute("aria-busy");
    await expect(pager(page).locator(".tx-pager-busy.is-pending")).toHaveCount(0);
  });

  test("the pager controls are at least 44px and the current page and links meet 4.5:1 contrast", async ({ page }) => {
    await page.goto(`/transactions?period=${state.thisMonth}&page=6`);
    await expect(rows(page)).toHaveCount(10);
    await expect(pager(page).locator('[aria-current="page"]')).toHaveText("Page 6");
    const targets = await pager(page).locator("a, .is-disabled, [aria-current='page']").evaluateAll((elements) => elements.map((element) => {
      const box = element.getBoundingClientRect();
      return { text: element.textContent.trim(), width: box.width, height: box.height };
    }));
    assert.ok(targets.length >= 6);
    for (const target of targets) {
      assert.ok(target.width >= 44 && target.height >= 44, `target ${target.text} is ${target.width}x${target.height}`);
    }
    const contrast = await page.evaluate(() => {
      const luminance = (rgb) => {
        const [r, g, b] = rgb.match(/[\d.]+/g).slice(0, 3).map((value) => {
          const channel = Number(value) / 255;
          return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      const ratio = (a, b) => {
        const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
        return (high + 0.05) / (low + 0.05);
      };
      // The background is the nearest ancestor with an opaque fill.
      const background = (element) => {
        for (let node = element; node; node = node.parentElement) {
          const value = getComputedStyle(node).backgroundColor;
          if (value !== "rgba(0, 0, 0, 0)" && value !== "transparent") return value;
        }
        return "rgb(11, 11, 12)";
      };
      const check = (selector) => {
        const element = document.querySelector(selector);
        const style = getComputedStyle(element);
        return ratio(style.color, background(element));
      };
      return {
        current: check('.tx-pager [aria-current="page"]'),
        number: check(".tx-pager a.tx-pager-number"),
        step: check(".tx-pager a.tx-pager-step"),
      };
    });
    // The disabled Next exists only on the last page.
    await page.goto(`/transactions?period=${state.thisMonth}&page=12`);
    await expect(disabledStep(page, "Next")).toBeVisible();
    contrast.disabled = await page.evaluate(() => {
      const luminance = (rgb) => {
        const [r, g, b] = rgb.match(/[\d.]+/g).slice(0, 3).map((value) => {
          const channel = Number(value) / 255;
          return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      const element = document.querySelector(".tx-pager .is-disabled");
      let background = "rgb(11, 11, 12)";
      for (let node = element; node; node = node.parentElement) {
        const value = getComputedStyle(node).backgroundColor;
        if (value !== "rgba(0, 0, 0, 0)" && value !== "transparent") { background = value; break; }
      }
      const [high, low] = [luminance(getComputedStyle(element).color), luminance(background)].sort((x, y) => y - x);
      return (high + 0.05) / (low + 0.05);
    });
    for (const [name, value] of Object.entries(contrast)) {
      assert.ok(value >= 4.5, `${name} contrast is ${value.toFixed(2)}:1`);
    }
  });
});

test.describe("Transactions pager on phone", () => {
  test.use({ viewport: PHONE });

  test("phone shows Previous, Page N of M and Next, all at least 44px, on one line", async ({ page }) => {
    await page.goto(`/transactions?period=${state.thisMonth}&page=6`);
    await expect(rows(page)).toHaveCount(10);
    await expect(pager(page).locator(".tx-pager-status")).toBeVisible();
    await expect(pager(page).locator(".tx-pager-status")).toHaveText("Page 6 of 12");
    await expect(pager(page).locator(".tx-pager-status")).toHaveCSS("font-variant-numeric", "tabular-nums");
    await expect(pager(page).locator(".tx-pager-pages")).toBeHidden();
    await expect(pager(page).getByRole("link", { name: "Previous" })).toBeVisible();
    await expect(pager(page).getByRole("link", { name: "Next" })).toBeVisible();
    for (const control of [pager(page).getByRole("link", { name: "Previous" }), pager(page).getByRole("link", { name: "Next" })]) {
      const box = await control.boundingBox();
      assert.ok(box.width >= 44 && box.height >= 44, `phone step is ${box.width}x${box.height}`);
    }
    const nav = await pager(page).boundingBox();
    assert.ok(nav.height <= 60, `pager is ${nav.height}px tall, so it wrapped`);
    await pager(page).getByRole("link", { name: "Next" }).click();
    await expect(pager(page).locator(".tx-pager-status")).toHaveText("Page 7 of 12");
    await expect(countLine(page)).toHaveText("Showing 61–70 of 117 transactions");
  });
});

test.describe("Transactions pager screenshots", () => {
  test("screenshots for each state at 1440x900, 1920x1000 and 390x844", async ({ page }) => {
    await mkdir(SHOTS, { recursive: true });
    const states = [
      ["01-first-page", `/transactions?period=${state.thisMonth}`],
      ["02-middle-both-ellipses", `/transactions?period=${state.thisMonth}&page=6`],
      ["03-last-page", `/transactions?period=${state.thisMonth}&page=12`],
      ["04-two-pages", `/transactions?period=${state.lastMonth}`],
      ["05-one-page", `/transactions?period=${state.earlier}`],
      ["06-search-pages", `/transactions?period=${state.thisMonth}&q=Bento&page=2`],
    ];
    for (const [label, viewport] of [["1440", DESKTOP], ["1920", WIDE], ["390", PHONE]]) {
      await page.setViewportSize(viewport);
      for (const [stateName, url] of states) {
        await page.goto(url);
        await expect(rows(page).first()).toBeVisible();
        await settle(page);
        await page.screenshot({ path: path.join(SHOTS, `${label}-${stateName}.png`), fullPage: true });
      }
      // Phone has no page numbers, so its keyboard shot focuses Next.
      await page.goto(`/transactions?period=${state.thisMonth}&page=6`);
      if (viewport === PHONE) {
        await pager(page).getByRole("link", { name: "Previous" }).focus();
        await page.keyboard.press("Tab");
        await expect(pager(page).getByRole("link", { name: "Next" })).toBeFocused();
      } else {
        await pager(page).getByRole("link", { name: "Page 5" }).focus();
        await page.keyboard.press("Tab");
        await expect(pager(page).getByRole("link", { name: "Page 7" })).toBeFocused();
      }
      await settle(page);
      // The viewport, not the full page: focusing a control scrolls the page, and a full-page capture of a scrolled page draws
      // the fixed sidebar and skip link at the scroll offset, which looks like a shift.
      await page.screenshot({ path: path.join(SHOTS, `${label}-07-keyboard-focus.png`) });
    }
    // Phone at the very bottom of the page: the pager is fully above the fixed bottom nav (#161 check a). The shot is the
    // viewport, not the full page, so it shows what the owner sees at the end of the list.
    await page.setViewportSize(PHONE);
    await page.goto(`/transactions?period=${state.thisMonth}&page=12`);
    await expect(rows(page).first()).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
    await expect.poll(() => page.evaluate(() => Math.round(window.scrollY + window.innerHeight) >= document.documentElement.scrollHeight - 1)).toBe(true);
    const ends = await page.evaluate(() => {
      const box = (selector) => document.querySelector(selector)?.getBoundingClientRect();
      const nav = box(".tx-pager");
      const bottomNav = box(".mobile-nav-shell");
      return { pagerBottom: nav.bottom, pagerTop: nav.top, bottomNavTop: bottomNav.top, viewport: window.innerHeight };
    });
    assert.ok(ends.pagerBottom <= ends.bottomNavTop, `pager bottom ${ends.pagerBottom} is under the bottom nav at ${ends.bottomNavTop}`);
    assert.ok(ends.pagerTop >= 0 && ends.pagerBottom <= ends.viewport, "pager is inside the viewport at the scroll end");
    await page.screenshot({ path: path.join(SHOTS, "390-08-scroll-end.png") });
  });

  // #161 check b: the skip link is fixed, so focusing it does not move the shell; no focused control sits under the sticky top bar.
  test("keyboard focus does not shift the page and no focused control is under the sticky top bar", async ({ page }) => {
    await page.goto(`/transactions?period=${state.thisMonth}&page=6`);
    await expect(rows(page)).toHaveCount(10);
    await settle(page);
    const titleTop = () => page.locator(".tx-title").evaluate((element) => element.getBoundingClientRect().top);
    const before = await titleTop();
    await page.keyboard.press("Tab");
    await expect(page.getByRole("link", { name: "Skip to main content" })).toBeFocused();
    assert.equal(await titleTop(), before, "focusing the skip link moved the title");
    for (let step = 0; step < 8; step += 1) {
      await page.keyboard.press("Tab");
      const focused = await page.evaluate(() => {
        const element = document.activeElement;
        const header = document.querySelector("header.app-header").getBoundingClientRect();
        const box = element.getBoundingClientRect();
        // Only a control that overlaps the bar horizontally can be hidden under it (the sidebar sits beside the bar).
        const overlaps = box.left < header.right - 0.5 && box.right > header.left + 0.5;
        // A control inside the bar is not hidden by it; the check is for controls the bar covers.
        const inHeader = document.querySelector("header.app-header").contains(element);
        const label = `${element.tagName.toLowerCase()} ${element.getAttribute("aria-label") ?? element.textContent.trim().slice(0, 30)}`;
        return { label, top: box.top, bottom: box.bottom, overlaps: overlaps && !inHeader, headerBottom: header.bottom, headerLeft: header.left, headerRight: header.right };
      });
      if (focused.overlaps) {
        assert.ok(focused.top >= focused.headerBottom - 0.5, `${focused.label} is under the top bar (${focused.top} < ${focused.headerBottom}, bar ${focused.headerLeft}-${focused.headerRight})`);
      }
    }
  });
});
