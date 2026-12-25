// #133: Add transaction is one form in the shared drawer, with a labelled Transaction type select. Every type saves through
// the same actions and validation as before; a refused save keeps what the owner typed and moves focus to the problem.
// Synthetic owner data only, created through the API. Nothing here is real financial data.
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
const SHOTS = path.join(os.homedir(), ".cache", "faylo-redesign-notes", "133-shots");
const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };
const PHONE_SHORT = { width: 390, height: 667 };

const TYPE_OPTIONS = ["Expense", "Income", "Card payment", "Transfer", "Adjustment"];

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

// The drawer is the only open dialog; its heading names the form.
function drawer(page) {
  return page.getByRole("dialog");
}

async function openAdd(page, query = "create=expense") {
  await page.goto(`/transactions?${query}`);
  await expect(page.locator("header.app-header")).toHaveCount(1);
  await expect(drawer(page)).toBeVisible();
}

async function screenshot(page, name, viewport) {
  await mkdir(SHOTS, { recursive: true });
  await page.addStyleTag({ content: "nextjs-portal{display:none !important}" });
  await page.waitForTimeout(250);
  await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); });
  await page.screenshot({ path: path.join(SHOTS, `${name}-${viewport.width}x${viewport.height}.png`) });
}

test.describe.configure({ mode: "serial" });

test.describe("Add transaction drawer (1440x900)", () => {
  test.use({ viewport: DESKTOP });

  test("the drawer has one labelled Transaction type select with the five types and no type links", async ({ page }) => {
    await openAdd(page);
    const select = drawer(page).getByLabel("Transaction type", { exact: true });
    await expect(select).toHaveValue("expense");
    const options = await select.locator("option").allTextContents();
    assert.deepEqual(options, TYPE_OPTIONS);
    await expect(page.locator(".transaction-create-types")).toHaveCount(0);
  });

  test("choosing another type opens that form in the same drawer and keeps the type select", async ({ page }) => {
    await openAdd(page);
    await drawer(page).getByLabel("Transaction type", { exact: true }).selectOption("income");
    await expect(page).toHaveURL(/create=income/);
    await expect(drawer(page).getByRole("heading", { name: "Add income", exact: true })).toBeVisible();
    await expect(drawer(page).getByLabel("Transaction type", { exact: true })).toHaveValue("income");
  });
});
