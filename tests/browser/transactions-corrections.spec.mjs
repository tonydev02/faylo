import assert from "node:assert/strict";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { APP_ORIGIN, AUTH_STATE_PATH } from "./constants.mjs";
import { openAddPaymentMethod } from "./payment-method-drawer.mjs";
import { capture, captureIssue36, expectWorkspaceAction, seedBudget, seedExpense, seedFlowOwner, tokyoDate } from "./transactions-flow.mjs";
import { chooseAccount } from "./account-chooser.mjs";
import { waitForHydration } from "./hydration.mjs";

// Fresh owner, part 3 of 4 (#187): category add, rename, archive and the mobile category layout, then corrections, voids,
// the filters, the card and transfer and adjustment forms. The owner is seeded through the API: accounts, Food, Transit,
// Salary, Pocket cash, the Food budget for this month, and the Lunch expense that the corrections and voids act on.
test.describe.configure({ mode: "serial" });

test("fresh-owner categories, corrections, voids, filters, transfers and adjustments, with the mobile layouts", async ({ page, browser, request }) => {
  const { token, ids } = await seedFlowOwner(request, { categories: { Food: "expense", Transit: "expense", Salary: "income" } });
  const economicDate = tokyoDate();
  const categoryMonth = economicDate.slice(0, 7);
  const lunchId = await seedExpense(request, token, {
    categoryId: ids.categories.Food, paymentMethodId: ids.pocketCash, accountId: ids.accounts.cash, occurredOn: economicDate, amount: "1200", merchant: "Lunch",
  });
  await seedBudget(request, token, { categoryId: ids.categories.Food, monthStart: `${categoryMonth}-01`, limitJpy: "2000" });
  const originalUrl = `${APP_ORIGIN}/transactions?selected=${lunchId}&q=Lunch&kind=expense&status=all`;

  const categoryRow = (target, name) => target.locator(".cat-row").filter({ has: target.locator(".cat-row-name", { hasText: name }) });
  const categoryDrawer = (target, name) => target.getByRole("dialog", { name, exact: true });
  const createDialog = page.getByRole("dialog", { name: "Add category", exact: true });
  const foodDrawer = categoryDrawer(page, "Food");
  const reportingMonthLabel = (month) => {
    const name = new Intl.DateTimeFormat("en-US", { month: "long", timeZone: "UTC" }).format(new Date(`${month}-01T00:00:00.000Z`));
    const currentMonth = new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Tokyo" }).slice(0, 7);
    return month === currentMonth ? `${name} · so far` : `${name} ${month.slice(0, 4)}`;
  };
  await page.goto(`/categories?month=${categoryMonth}`);

  await page.getByRole("link", { name: "Add category", exact: true }).click();
  await expect(createDialog).toBeVisible();
  await expect(createDialog.getByRole("heading", { name: "Add category", exact: true })).toBeVisible();
  await captureIssue36(page, "categories-create-desktop.png");
  await createDialog.getByLabel("Name", { exact: true }).fill("Synthetic Home");
  await createDialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect.poll(() => {
    const url = new URL(page.url());
    return url.pathname === "/categories" && url.searchParams.get("month") === categoryMonth && url.searchParams.get("categoryCreated") === "1";
  }).toBe(true);
  await expect(categoryRow(page, "Synthetic Home")).toBeVisible();

  await page.getByRole("link", { name: "Add category", exact: true }).click();
  await expect(createDialog).toBeVisible();
  await createDialog.getByLabel("Name", { exact: true }).fill("Synthetic Redirect Guard");
  await createDialog.locator('input[name="returnTo"]').evaluate((input) => { input.value = "https://external.invalid/"; });
  await createDialog.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page).toHaveURL(/\/categories\?categoryCreated=1$/);
  await expect(page.getByRole("heading", { name: "Categories", exact: true })).toBeVisible();

  const categoryMobileContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 1,
    isMobile: true,
    hasTouch: true,
    storageState: path.resolve(process.cwd(), AUTH_STATE_PATH),
  });
  const categoryMobile = await categoryMobileContext.newPage();
  await categoryMobile.goto(`/categories?month=${categoryMonth}`);
  await expect(categoryMobile.getByRole("heading", { level: 1, name: "Categories", exact: true })).toBeVisible();
  const categoryMobileDimensions = await categoryMobile.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, viewportWidth: window.innerWidth }));
  assert.ok(categoryMobileDimensions.scrollWidth <= categoryMobileDimensions.viewportWidth, `categories mobile layout overflows by ${categoryMobileDimensions.scrollWidth - categoryMobileDimensions.viewportWidth}px`);
  await captureIssue36(categoryMobile, "categories-populated-mobile.png", false);
  await categoryRow(categoryMobile, "Food").click();
  const categoryMobileDrawer = categoryDrawer(categoryMobile, "Food");
  await expect(categoryMobileDrawer).toBeVisible();
  await categoryMobileDrawer.getByRole("button", { name: "Edit budget", exact: true }).click();
  await expect(categoryMobileDrawer.getByLabel("Monthly limit · JPY")).toHaveValue("2,000");
  await expect(categoryMobileDrawer.locator(".cat-drawer-meta")).toContainText(`Expense · ${reportingMonthLabel(categoryMonth)}`);
  const categoryCloseBox = await categoryMobileDrawer.getByRole("button", { name: "Close", exact: true }).boundingBox();
  assert.ok(categoryCloseBox && categoryCloseBox.width >= 44 && categoryCloseBox.height >= 44, "mobile category drawer close target must be at least 44×44px");
  await captureIssue36(categoryMobile, "categories-selected-mobile.png", false);
  const selectedCategoryDimensions = await categoryMobile.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, viewportWidth: window.innerWidth }));
  assert.ok(selectedCategoryDimensions.scrollWidth <= selectedCategoryDimensions.viewportWidth, `selected category mobile layout overflows by ${selectedCategoryDimensions.scrollWidth - selectedCategoryDimensions.viewportWidth}px`);
  await categoryMobileDrawer.locator(".cat-budget-toggle").scrollIntoViewIfNeeded();
  await captureIssue36(categoryMobile, "categories-budget-editing-mobile.png", false);
  await categoryMobileDrawer.getByRole("button", { name: "Close", exact: true }).click();
  await expect(categoryMobileDrawer).toBeHidden();
  await categoryRow(categoryMobile, "Transit").click();
  const categoryMobileTransit = categoryDrawer(categoryMobile, "Transit");
  await expect(categoryMobileTransit.getByRole("button", { name: "Set budget", exact: true })).toBeVisible();
  await categoryMobileTransit.locator(".cat-budget-toggle").scrollIntoViewIfNeeded();
  await captureIssue36(categoryMobile, "categories-budget-empty-mobile.png", false);
  await categoryMobileTransit.getByRole("button", { name: "Close", exact: true }).click();
  await expect(categoryMobileTransit).toBeHidden();
  await categoryMobile.getByRole("link", { name: "Add category", exact: true }).click();
  await captureIssue36(categoryMobile, "categories-create-mobile.png", false);
  await categoryMobileContext.close();

  await page.goto(`/categories?month=${categoryMonth}`);
  await categoryRow(page, "Food").click();
  await expect(foodDrawer).toBeVisible();
  await foodDrawer.getByRole("button", { name: "Category settings", exact: true }).click();
  await foodDrawer.getByLabel("Archive this category", { exact: true }).check();
  await foodDrawer.getByRole("button", { name: "Archive category", exact: true }).click();
  await expect(page).toHaveURL(/categoryArchived=1$/);
  await expect(foodDrawer.getByRole("status")).toContainText("Category archived. Existing transactions keep their history.");
  await expect(foodDrawer.locator(".cat-drawer-meta")).toContainText("Archived");

  const correctionSource = new URL(originalUrl);
  correctionSource.searchParams.set("from", economicDate);
  correctionSource.searchParams.set("to", economicDate);
  await page.goto(correctionSource.toString());
  await page.getByRole("link", { name: "Correct transaction" }).click();
  await page.getByLabel("Amount", { exact: true }).fill("1500");
  await page.getByLabel("Category").selectOption({ label: "Transit" });
  await page.getByLabel("Why is this being corrected?").fill("Corrected amount and category");
  await page.getByRole("button", { name: "Save correction" }).click();
  const replacementUrl = await expectWorkspaceAction(page, "notice", "corrected", { q: "Lunch", kind: "expense", status: "all", from: economicDate, to: economicDate, page: null });
  await expect(page.getByRole("status")).toContainText("Correction saved.");
  await expect(page.getByRole("dialog").getByText("−¥1,500", { exact: true })).toBeVisible();

  await page.goto("/");
  await expect(page.getByRole("region", { name: "Monthly summary" }).getByText("¥1,500", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Estimated net worth" }).getByTestId("tracked-assets-total")).toHaveText("¥98,500");

  await page.goto(originalUrl);
  await expect(page.getByText("Voided · corrected", { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "Correction audit" })).toBeVisible();
  await expect(page.getByText("Corrected amount and category", { exact: true })).toBeVisible();

  await page.goto(replacementUrl);
  await page.getByText("Void transaction", { exact: true }).first().click();
  await page.getByLabel("Reason for voiding").fill("Synthetic standalone void smoke test");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Void transaction" }).click();
  await expectWorkspaceAction(page, "notice", "voided", { q: "Lunch", kind: "expense", status: "all", from: economicDate, to: economicDate, page: null });
  await expect(page.getByRole("status")).toContainText("Transaction voided.");

  await page.goto("/");
  const recentActivity = page.getByRole("region", { name: "Recent activity" });
  await expect(recentActivity.getByText(/No posted activity yet\./)).toBeVisible();
  await expect(recentActivity.getByRole("link", { name: /Lunch/ })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Monthly summary" }).getByText("No posted income or spending this period.", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Estimated net worth" }).getByTestId("tracked-assets-total")).toHaveText("¥100,000");

  await page.goto("/transactions?create=income&q=Salary&kind=income&status=all&page=2");
  await page.getByLabel("Amount", { exact: true }).fill("5000");
  await page.getByLabel("Category").selectOption({ label: "Salary" });
  await chooseAccount(page, "Payment method and account", { name: "Browser cash account", detail: "Pocket cash · Cash" });
  await page.getByLabel(/Merchant or source/).fill("Salary");
  await page.getByRole("button", { name: "Save transaction" }).click();
  await expectWorkspaceAction(page, "notice", "created", { q: "Salary", kind: "income", status: "all", page: null });

  await page.goto("/");
  const income = page.getByRole("region", { name: "Monthly summary" });
  await expect(income.getByText("¥5,000", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Estimated net worth" }).getByTestId("tracked-assets-total")).toHaveText("¥105,000");

  await page.goto("/transactions?create=expense");
  await page.getByLabel("Amount", { exact: true }).fill("999");

  const typeWarningPromise = page.waitForEvent("dialog");
  // #133: the type is a select in the drawer, so changing it is the same guarded switch the old tab links made.
  const typeSwitch = page.getByLabel("Transaction type", { exact: true }).selectOption("income");
  const typeWarning = await typeWarningPromise;
  await typeWarning.dismiss();
  await typeSwitch;
  await expect(page).toHaveURL(/create=expense/);
  await expect(page.getByRole("heading", { name: "Add expense" })).toBeVisible();
  await expect(page.getByLabel("Amount", { exact: true })).toHaveValue("999");

  const backWarningPromise = page.waitForEvent("dialog");
  await page.evaluate(() => window.history.back());
  const backWarning = await backWarningPromise;
  await backWarning.dismiss();
  await expect(page).toHaveURL(/create=expense/);
  await expect(page.getByLabel("Amount", { exact: true })).toHaveValue("999");

  const reloadWarningPromise = page.waitForEvent("dialog");
  void page.evaluate(() => window.location.reload()).catch(() => {});
  const reloadWarning = await reloadWarningPromise;
  await reloadWarning.dismiss();
  await expect(page.getByLabel("Amount", { exact: true })).toHaveValue("999");

  // #132: the drawer is modal, so the shell, the filters and the list behind an open draft cannot be used. Leaving goes
  // through the drawer: Escape asks first, and so does its close control (below).
  // The press is not awaited: the discard prompt blocks the page until the dialog is answered.
  const escapeWarningPromise = page.waitForEvent("dialog");
  const escapePress = page.keyboard.press("Escape");
  const escapeWarning = await escapeWarningPromise;
  assert.match(escapeWarning.message(), /unsaved changes/);
  await escapeWarning.dismiss();
  await escapePress;
  await expect(page).toHaveURL(/create=expense/);
  await expect(page.getByLabel("Amount", { exact: true })).toHaveValue("999");
  const closeWarningPromise = page.waitForEvent("dialog");
  const closeDraft = page.getByRole("button", { name: "Close", exact: true }).click();
  const closeWarning = await closeWarningPromise;
  await closeWarning.dismiss();
  await closeDraft;
  await expect(page.getByLabel("Amount", { exact: true })).toHaveValue("999");
  const discardDraftWarningPromise = page.waitForEvent("dialog");
  const discardDraftClose = page.getByRole("button", { name: "Close", exact: true }).click();
  const discardDraftWarning = await discardDraftWarningPromise;
  await discardDraftWarning.accept();
  await discardDraftClose;
  await expect(page).not.toHaveURL(/create=expense/);

  await page.goto("/transactions");
  // #131: search is the top-bar field, applied on Enter; Filters keeps it.
  await page.locator("#header-search-input").fill("Lunch");
  await page.locator("#header-search-input").press("Enter");
  await expect(page).toHaveURL((url) => url.searchParams.get("q") === "Lunch");
  await waitForHydration(page.getByRole("button", { name: "Filters" }));
  await page.getByRole("button", { name: "Filters" }).click();
  await page.getByLabel("Type").selectOption("expense");
  await page.getByLabel("Status").selectOption("voided");
  await page.getByLabel("From").fill(economicDate);
  await page.getByLabel("Through").fill(economicDate);
  await page.getByRole("button", { name: "Apply filters" }).click();
  await expect(page.getByText(/^Showing 2 of \d+ transactions$/)).toBeVisible();
  await expect(page.getByRole("link", { name: /Lunch/ })).toHaveCount(2);
  await expect(page.getByRole("link", { name: /Lunch Food .*Voided · corrected/ })).toBeVisible();
  await capture(page, "issue-5-transactions-desktop.png");
  // The list URL must carry every applied filter before it is read; the Lunch rows alone do not prove the navigation landed.
  await expect(page).toHaveURL(/[?&]kind=expense(&|$)/);
  await expect(page).toHaveURL(/[?&]status=voided(&|$)/);
  const filteredListUrl = page.url();
  await page.getByRole("link", { name: /Lunch Food .*Voided · corrected/ }).click();
  await expect(page.getByRole("dialog").getByRole("heading", { name: "Lunch" })).toBeVisible();
  const selectedQuery = await page.evaluate(() => Object.fromEntries(new URLSearchParams(window.location.search)));
  assert.equal(selectedQuery.q, "Lunch");
  assert.equal(selectedQuery.kind, "expense");
  assert.equal(selectedQuery.status, "voided");
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await expect(page).toHaveURL(filteredListUrl);
  await page.goto("/settings");
  const drawer = await openAddPaymentMethod(page);
  await drawer.getByLabel("Method type").selectOption("credit_card");
  await drawer.getByLabel("Method name").fill("Travel card");
  await expect(drawer.getByLabel("Linked bank or cash account")).toBeDisabled();
  await drawer.getByRole("button", { name: "Add payment method", exact: true }).click();
  await expect(page).toHaveURL(/\/settings\?methodCreated=1(?:&|$)/);
  await expect(page.getByText("Travel card", { exact: true })).toBeVisible();

  await page.goto("/transactions?create=expense&q=Card&kind=expense&status=all&page=2");
  await page.getByLabel("Amount", { exact: true }).fill("10000");
  const cardDate = await page.getByLabel("Transaction date").inputValue();
  const futureSettlementDate = new Date(`${cardDate}T00:00:00.000Z`);
  futureSettlementDate.setUTCDate(futureSettlementDate.getUTCDate() + 1);
  const futurePaymentDate = futureSettlementDate.toISOString().slice(0, 10);
  await page.getByLabel("Category").selectOption({ label: "Transit" });
  await chooseAccount(page, "Payment method and account", { name: "Travel card", detail: "Credit card" });
  await page.getByLabel(/Merchant or source/).fill("Card purchase");
  await page.getByRole("button", { name: "Save transaction" }).click();
  await expectWorkspaceAction(page, "notice", "created", { q: "Card", kind: "expense", status: "all", page: null });
  await expect(page.getByRole("dialog").getByText("−¥10,000", { exact: true })).toBeVisible();
  await expect(page.getByText("Credit-card expense · no account movement", { exact: true })).toBeVisible();

  await page.goto("/");
  const cardSpending = page.getByRole("region", { name: "Monthly summary" });
  await expect(cardSpending.getByText("¥10,000", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Estimated net worth" }).getByTestId("tracked-assets-total")).toHaveText("¥105,000");

  await page.goto(`/transactions/settlement?q=Travel&kind=card_settlement&status=all&from=${futurePaymentDate}&to=${futurePaymentDate}&page=2`);
  await expect(page.getByRole("heading", { name: "Settle a credit card" })).toBeVisible();
  await page.getByLabel("Settlement amount").fill("10000");
  // #132: the settlement form is in the drawer, whose accessible name also contains "Credit card"; the exact label is the select.
  await page.getByLabel("Credit card", { exact: true }).selectOption({ label: "Travel card" });
  await chooseAccount(page, "Pay from funded account", { name: "Browser cash account" });
  await page.getByLabel("Payment date").fill(futurePaymentDate);
  await page.getByLabel(/Note/).fill("Card payment");
  await expect(page.getByText(/Faylo does not track outstanding card balances/)).toBeVisible();
  await capture(page, "issue-6-card-settlement-desktop.png");
  await page.getByRole("button", { name: "Record card settlement" }).click();
  await expectWorkspaceAction(page, "notice", "settled", { q: "Travel", kind: "card_settlement", status: "all", from: futurePaymentDate, to: futurePaymentDate, page: null });
  await expect(page.getByRole("status")).toHaveText("Card settlement recorded. The selected account balance reflects it from the payment date; spending totals are unchanged.");
  await expect(page.getByText("Paid from Browser cash account · one debit in JPY", { exact: true })).toBeVisible();

  await page.goto("/");
  await expect(page.getByRole("region", { name: "Monthly summary" }).getByText("¥10,000", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Estimated net worth" }).getByTestId("tracked-assets-total")).toHaveText("¥105,000");
  await page.goto("/transactions");
  await page.locator("#header-search-input").fill("Travel card");
  await page.locator("#header-search-input").press("Enter");
  await expect(page).toHaveURL((url) => url.searchParams.get("q") === "Travel card");
  await waitForHydration(page.getByRole("button", { name: "Filters" }));
  await page.getByRole("button", { name: "Filters" }).click();
  await page.getByLabel("Type").selectOption("card_settlement");
  await page.getByLabel("Status").selectOption("posted");
  await page.getByRole("button", { name: "Apply filters" }).click();
  await expect(page.getByRole("link", { name: /Card settlement/ })).toHaveCount(1);

  await page.goto("/transactions/transfer?q=Browser&kind=transfer&status=all&page=2");
  await chooseAccount(page, "From account", { name: "Browser cash account" });
  await chooseAccount(page, "To account", { name: "Browser investment account" });
  await page.getByLabel("Amount sent").fill("3000");
  await page.getByLabel("Amount received").fill("2999");
  await page.getByRole("button", { name: "Review transfer" }).click();
  await expect(page.getByText("Same-currency transfers must send and receive the same amount.", { exact: true })).toBeVisible();
  await page.getByLabel("Amount received").fill("3000");
  await page.getByRole("button", { name: "Review transfer" }).click();
  await expect(page.getByRole("heading", { name: "Review transfer" })).toBeVisible();
  await expect(page.getByText("From · Browser cash account", { exact: true })).toBeVisible();
  await expect(page.getByText("To · Browser investment account", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Confirm and post transfer" })).toBeVisible();
  await page.getByRole("button", { name: "Confirm and post transfer" }).click();
  const sameCurrencyTransferUrl = await expectWorkspaceAction(page, "notice", "transferred", { q: "Browser", kind: "transfer", status: "all", page: null });
  await expect(page.getByRole("heading", { name: "Browser cash account → Browser investment account" })).toBeVisible();
  await expect(page.getByText("Amounts sent and received", { exact: true })).toBeVisible();
  await expect(page.getByText("−¥3,000", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("+¥3,000", { exact: true }).first()).toBeVisible();

  await page.getByText("Void transaction", { exact: true }).first().click();
  await page.getByLabel("Reason for voiding").fill("Synthetic transfer reversal");
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Void transaction" }).click();
  await expectWorkspaceAction(page, "notice", "voided", { q: "Browser", kind: "transfer", status: "all", page: null });
  await expect(page.getByRole("heading", { name: "Voiding audit" })).toBeVisible();
  await expect(page.getByText("Synthetic transfer reversal", { exact: true })).toBeVisible();
  await page.goto(sameCurrencyTransferUrl);
  await expect(page.getByRole("dialog").getByText("Voided", { exact: true }).first()).toBeVisible();

  await page.goto("/transactions/transfer");
  await chooseAccount(page, "From account", { name: "Browser cash account" });
  await chooseAccount(page, "To account", { name: "Browser VND account" });
  await page.getByLabel("Amount sent").fill("1000");
  await page.getByLabel("Amount received").fill("180000");
  await page.getByRole("button", { name: "Review transfer" }).click();
  await expect(page.getByText(/Actual amounts in JPY and VND/)).toBeVisible();
  await expect(page.getByText(/No exchange rate is inferred or recorded/)).toBeVisible();
  await capture(page, "issue-7-transfer-desktop.png");
  await page.getByRole("button", { name: "Confirm and post transfer" }).click();
  await expect(page).toHaveURL(/\/transactions\?selected=[0-9a-f-]+&notice=transferred$/);
  await expect(page.getByText("−¥1,000", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("+₫180,000", { exact: true }).first()).toBeVisible();

  await page.goto(`/transactions/adjustment?q=Synthetic&kind=balance_adjustment&status=all&from=${cardDate}&to=${cardDate}&page=2`);
  await chooseAccount(page, "Account", { name: "Browser VND account" });
  await page.getByLabel("Signed amount").fill("100");
  await page.getByLabel("Why is the balance changing?").fill("Synthetic VND reconciliation");
  await page.getByRole("button", { name: "Review adjustment" }).click();
  await expect(page.getByRole("heading", { name: "Review balance adjustment" })).toBeVisible();
  await expect(page.getByText("+₫100", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Confirm and post adjustment" }).click();
  await expectWorkspaceAction(page, "notice", "adjusted", { q: "Synthetic", kind: "balance_adjustment", status: "all", from: cardDate, to: cardDate, page: null });
  await expect(page.getByRole("heading", { name: "Adjustment explanation" })).toBeVisible();
  await expect(page.getByText("Synthetic VND reconciliation", { exact: true })).toBeVisible();

  await page.goto("/");
  await expect(page.getByRole("region", { name: "Monthly summary" }).getByText("¥5,000", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Monthly summary" }).getByText("¥10,000", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Estimated net worth" })).toContainText("₫180,100");

  await page.goto("/transactions");
  await page.locator("#header-search-input").fill("Browser cash account");
  await page.locator("#header-search-input").press("Enter");
  await expect(page).toHaveURL((url) => url.searchParams.get("q") === "Browser cash account");
  await waitForHydration(page.getByRole("button", { name: "Filters" }));
  await page.getByRole("button", { name: "Filters" }).click();
  await page.getByLabel("Type").selectOption("transfer");
  await page.getByLabel("Status").selectOption("posted");
  await page.getByRole("button", { name: "Apply filters" }).click();
  await expect(page.getByRole("link", { name: /Browser cash account → Browser VND account/ })).toHaveCount(1);

  await page.goto("/transactions");
  await page.locator("#header-search-input").fill("Synthetic VND reconciliation");
  await page.locator("#header-search-input").press("Enter");
  await expect(page).toHaveURL((url) => url.searchParams.get("q") === "Synthetic VND reconciliation");
  await waitForHydration(page.getByRole("button", { name: "Filters" }));
  await page.getByRole("button", { name: "Filters" }).click();
  await page.getByLabel("Type").selectOption("balance_adjustment");
  await page.getByLabel("Status").selectOption("posted");
  await page.getByRole("button", { name: "Apply filters" }).click();
  await expect(page.getByRole("link", { name: /Balance adjustment/ })).toHaveCount(1);
  await page.goto("/transactions/transfer");
  await chooseAccount(page, "From account", { name: "Browser cash account" });
  await chooseAccount(page, "To account", { name: "Browser VND account" });
  await page.getByLabel("Amount sent").fill("2500");
  await page.getByLabel("Amount received").fill("450000");
  await page.getByLabel("Economic date").fill(futurePaymentDate);
  await page.getByRole("button", { name: "Review transfer" }).click();
  await expect(page.getByRole("heading", { name: "Review transfer" })).toBeVisible();
  await page.getByRole("button", { name: "Confirm and post transfer" }).click();
  await expect(page).toHaveURL(/\/transactions\?selected=[0-9a-f-]+&notice=transferred$/);
  await expect(page.getByText(/^Effective time ·/)).toHaveCount(0);
  await expect(page.getByText(/^Recorded at ·/)).toBeVisible();

  await page.goto("/transactions/adjustment");
  await chooseAccount(page, "Account", { name: "Browser VND account" });
  await page.getByLabel("Signed amount").fill("350");
  await page.getByLabel("Economic date").fill(futurePaymentDate);
  await page.getByLabel("Why is the balance changing?").fill("Synthetic future-effective adjustment");
  await page.getByRole("button", { name: "Review adjustment" }).click();
  await expect(page.getByRole("heading", { name: "Review balance adjustment" })).toBeVisible();
  await page.getByRole("button", { name: "Confirm and post adjustment" }).click();
  await expect(page).toHaveURL(/\/transactions\?selected=[0-9a-f-]+&notice=adjusted$/);

  await page.goto("/");
  await expect(page.getByRole("region", { name: "Monthly summary" }).getByText("¥5,000", { exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Monthly summary" }).getByText("¥10,000", { exact: true })).toBeVisible();
  const todayBalances = page.getByRole("region", { name: "Estimated net worth" });
  await expect(todayBalances.getByTestId("tracked-assets-total")).toHaveText("¥104,000");
  await expect(todayBalances).toContainText("₫180,100");


  const mobileContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 1,
    isMobile: true,
    hasTouch: true,
    storageState: path.resolve(process.cwd(), AUTH_STATE_PATH),
  });
  const mobile = await mobileContext.newPage();
  await mobile.goto("/transactions");
  await mobile.getByRole("button", { name: "Search transactions" }).click();
  await mobile.locator("#header-search-input").fill("Salary");
  await mobile.locator("#header-search-input").press("Enter");
  await expect(mobile).toHaveURL((url) => url.searchParams.get("q") === "Salary");
  await waitForHydration(mobile.getByRole("button", { name: "Filters" }));
  await mobile.getByRole("button", { name: "Filters" }).click();
  await mobile.getByLabel("Type").selectOption("income");
  await mobile.getByLabel("Status").selectOption("posted");
  await mobile.getByLabel("From").fill(economicDate);
  await mobile.getByLabel("Through").fill(economicDate);
  await mobile.getByRole("button", { name: "Apply filters" }).click();
  // "Apply filters" replaces the search form when the new URL arrives: wait for it, so the next tap is not lost (#215).
  await expect(mobile).toHaveURL(/[?&]kind=income/);
  assert.equal(new URL(mobile.url()).searchParams.has("status"), false, "Posted is the default and is left out of the address");
  await expect(mobile.getByRole("link", { name: /Salary/ })).toHaveCount(1);
  const dimensions = await mobile.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, viewportWidth: window.innerWidth }));
  assert.ok(dimensions.scrollWidth <= dimensions.viewportWidth, `mobile layout overflows by ${dimensions.scrollWidth - dimensions.viewportWidth}px`);
  await mobile.getByRole("region", { name: "Transaction list" }).scrollIntoViewIfNeeded();
  await capture(mobile, "issue-5-transactions-mobile.png", false);

  // The toggle works before the page is interactive too (#215), so one tap is enough.
  await mobile.getByRole("button", { name: "Search transactions" }).click();
  await expect(mobile.locator("#header-search-input")).toBeVisible();

  await mobile.locator("#header-search-input").fill("no matching synthetic transaction");

  await mobile.locator("#header-search-input").press("Enter");
  await expect(mobile).toHaveURL((url) => url.searchParams.get("q") === "no matching synthetic transaction");
  await waitForHydration(mobile.getByRole("button", { name: "Filters" }));
  await mobile.getByRole("button", { name: "Filters" }).click();
  await mobile.getByRole("button", { name: "Apply filters" }).click();
  // #195 (P-039): a search names itself in the empty state, with Clear search.
  await expect(mobile.getByRole("heading", { name: "No transactions match “no matching synthetic transaction”", exact: true })).toBeVisible();
  await mobile.goto("/transactions/settlement");
  await mobile.getByLabel("Settlement amount").fill("10000");
  await mobile.getByLabel("Credit card", { exact: true }).selectOption({ label: "Travel card" });
  await chooseAccount(mobile, "Pay from funded account", { name: "Browser cash account" });
  await mobile.getByLabel("Payment date").fill(cardDate);
  await mobile.getByLabel(/Note/).fill("Card payment");
  await expect(mobile.getByText(/Faylo does not track outstanding card balances/)).toBeVisible();
  const settlementDimensions = await mobile.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, viewportWidth: window.innerWidth }));
  assert.ok(settlementDimensions.scrollWidth <= settlementDimensions.viewportWidth, `mobile settlement layout overflows by ${settlementDimensions.scrollWidth - settlementDimensions.viewportWidth}px`);
  await mobile.setViewportSize({ width: 390, height: 1600 });
  await mobile.evaluate(() => window.scrollTo(0, 0));
  await capture(mobile, "issue-6-card-settlement-mobile.png", false);
  await mobile.setViewportSize({ width: 390, height: 844 });
  await mobile.goto("/transactions/adjustment");
  await chooseAccount(mobile, "Account", { name: "Browser investment account" });
  await mobile.getByLabel("Signed amount").fill("-250");
  await mobile.getByLabel("Why is the balance changing?").fill("Synthetic mobile balance reconciliation");
  await mobile.getByRole("button", { name: "Review adjustment" }).click();
  await expect(mobile.getByRole("heading", { name: "Review balance adjustment" })).toBeVisible();
  await expect(mobile.getByText("−¥250", { exact: true })).toBeVisible();
  const movementDimensions = await mobile.evaluate(() => ({ scrollWidth: document.documentElement.scrollWidth, viewportWidth: window.innerWidth }));
  assert.ok(movementDimensions.scrollWidth <= movementDimensions.viewportWidth, `mobile adjustment layout overflows by ${movementDimensions.scrollWidth - movementDimensions.viewportWidth}px`);
  await mobile.setViewportSize({ width: 390, height: 1600 });
  await mobile.evaluate(() => window.scrollTo(0, 0));
  await capture(mobile, "issue-7-adjustment-mobile.png");
  await mobile.setViewportSize({ width: 390, height: 844 });
  await mobile.getByRole("button", { name: "Confirm and post adjustment" }).click();
  await expect(mobile).toHaveURL(/\/transactions\?selected=[0-9a-f-]+&notice=adjusted$/);
  await expect(mobile.getByRole("dialog").getByText("−¥250", { exact: true })).toBeVisible();
  const transactionCloseBox = await mobile.getByRole("button", { name: "Close", exact: true }).boundingBox();
  assert.ok(transactionCloseBox && transactionCloseBox.width >= 44 && transactionCloseBox.height >= 44, "mobile transaction drawer close target must be at least 44×44px");
  await mobileContext.close();
});
