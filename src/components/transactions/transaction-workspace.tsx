import { randomUUID } from "node:crypto";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { cookies } from "next/headers";
import { AppShell } from "@/components/app-shell";
import { AmountVisibilityRoot } from "@/components/dashboard/amount-visibility";
import { buildAccountDisplays, type AccountDisplays } from "@/lib/accounts/chooser-displays";
import { readAccountChooserValues } from "@/lib/accounts/chooser-read";
import { AMOUNT_VISIBILITY_COOKIE, amountsHiddenFromCookie } from "@/lib/dashboard/amount-visibility-cookie";
import { listAccounts } from "@/lib/accounts/repository";
import { MasterDetailFrame } from "@/components/master-detail-frame";
import { AccountMovementForm } from "@/components/transactions/account-movement-form";
import { CardSettlementForm } from "@/components/transactions/card-settlement-form";
import { ReportingConversionLoading, ReportingConversionSection } from "@/components/transactions/reporting-conversion-section";
import { TransactionFilterToolbar } from "@/components/transactions/transaction-filter-toolbar";
import { TransactionPeriodPicker, TransactionPeriodTotals } from "@/components/transactions/transaction-period-bar";
import { TransactionDrawer } from "@/components/transactions/transaction-drawer";
import { TransactionForm } from "@/components/transactions/transaction-form";
import { TransactionList } from "@/components/transactions/transaction-list";
import { TransactionTile } from "@/components/transactions/transaction-tile";
import { TransactionPager } from "@/components/transactions/transaction-pager";
import { TransactionTypeSelect } from "@/components/transactions/transaction-type-select";
import { CREATE_TYPE_OPTIONS, type CreateTypeValue } from "@/lib/transactions/create-types";
import { VoidTransactionForm } from "@/components/transactions/void-transaction-form";
import { supportedCurrencies } from "@/lib/accounts/money";
import { periodCashFlow, periodTotalsFilterNote } from "@/lib/dashboard/period-totals";
import { getReportingPeriod, getReportingPeriodSettings, listEarliestPeriodKey, listMonthlyDashboardTotals, listReportingPeriods, listUpcomingReportingPeriods } from "@/lib/dashboard/repository";
import { matchPeriodToRange } from "@/lib/dashboard/reporting-period";
import { clampPage, pageCount, pageItems, pageSpan, parsePageParam, TRANSACTION_LIST_PAGE_SIZE } from "@/lib/transactions/pager";
import { dateInTimezone, formatRecordingTime, formatSignedAmount, formatTransactionAmount, formatTransactionDate } from "@/lib/transactions/presentation";
import { tokyoDateToday } from "@/lib/transactions/fx-types";
import { isWarningNotice, parseSuccessNotice, successMessage } from "@/lib/transactions/drawer-notice";
import { isUpcoming, recordCategoryPath, transactionListRow, transactionTitle, fundingLabel, type ListCategory, type TransactionListRow } from "@/lib/transactions/list-rows";
import { getUserTimezone, listCategoryDisplay, listTransactionSetup, listTransactions, type TransactionFilters, type TransactionRecord, type TransactionSetup } from "@/lib/transactions/repository";
import { countedRangeStatus, hiddenVoidedLabel, isStatusFiltered, parseStatusFilter } from "@/lib/transactions/status-filter";
import { isValidTransactionDate, validateTransactionId, type TransactionEventKind } from "@/lib/transactions/validation";
import { categoryFilterOptions, filterCategoryLabel, filterOptionList, unavailableFilterMessage, unknownFilterReferenceKind } from "@/lib/transactions/filter-references";
import { isCategorySetUp } from "@/lib/categories/structure-repository";
import { postAccountTransferAction, postBalanceAdjustmentAction, recordCardSettlementAction, createTransactionAction, correctTransactionAction } from "@/app/transactions/actions";

// No filter at all, for reads that must find any entry. The list's own default is posted entries only (#281).
const EMPTY_FILTERS: TransactionFilters = {
  search: "",
  kind: "all",
  status: "all",
  occurredFrom: "",
  occurredThrough: "",
  categoryId: "",
  accountId: "",
  missingJpyConversion: false,
};

const CREATE_MODES = ["expense", "income", "transfer", "settlement", "adjustment"] as const;
type CreateMode = typeof CREATE_MODES[number];
type SearchParams = Record<string, string | string[] | undefined>;
type WorkspaceQuery = {
  selected: string | null;
  create: CreateMode | null;
  editing: boolean;
  success: string | null;
};

type Owner = { id: string; email: string | null };

function scalar(query: SearchParams, key: string): string {
  return typeof query[key] === "string" ? query[key] as string : "";
}

function transactionHref(
  filters: TransactionFilters,
  page: number,
  state: Partial<Pick<WorkspaceQuery, "selected" | "create" | "editing" | "success">> = {},
): string {
  const query = new URLSearchParams();
  if (filters.search) query.set("q", filters.search);
  if (filters.kind !== "all") query.set("kind", filters.kind);
  if (isStatusFiltered(filters.status)) query.set("status", filters.status);
  if (filters.occurredFrom) query.set("from", filters.occurredFrom);
  if (filters.occurredThrough) query.set("to", filters.occurredThrough);
  if (filters.categoryId) query.set("category", filters.categoryId);
  if (filters.accountId) query.set("account", filters.accountId);
  if (filters.missingJpyConversion) query.set("missingJpy", "1");
  if (page > 1) query.set("page", String(page));
  if (state.selected) query.set("selected", state.selected);
  if (state.create) query.set("create", state.create);
  if (state.editing) query.set("edit", "1");
  if (state.success) query.set("notice", state.success);
  return `/transactions${query.size ? `?${query.toString()}` : ""}`;
}

function parseFilters(query: SearchParams): TransactionFilters {
  const requestedKind = scalar(query, "kind");
  return {
    search: scalar(query, "q").trim(),
    kind: requestedKind === "income" || requestedKind === "expense" || requestedKind === "card_settlement"
      || requestedKind === "transfer" || requestedKind === "balance_adjustment" ? requestedKind as TransactionEventKind : "all",
    status: parseStatusFilter(scalar(query, "status")),
    occurredFrom: scalar(query, "from"),
    occurredThrough: scalar(query, "to"),
    // Ids are compared in lowercase. A malformed one is kept as typed and is then unknown, so the page reports it invalid.
    categoryId: scalar(query, "category").trim().toLowerCase(),
    accountId: scalar(query, "account").trim().toLowerCase(),
    missingJpyConversion: scalar(query, "missingJpy") === "1",
  };
}

function parseCreateMode(value: string): CreateMode | null {
  return CREATE_MODES.includes(value as CreateMode) ? value as CreateMode : null;
}

function parseSuccess(query: SearchParams): string | null {
  return parseSuccessNotice(scalar(query, "notice"), scalar(query, "fx"));
}

function eventLabel(record: TransactionRecord): string {
  if (record.kind === "balance_adjustment") return "Balance adjustment";
  if (record.kind === "card_settlement") return "Card settlement";
  if (record.kind === "transfer") return "Own-account transfer";
  return record.kind === "expense" ? "Expense" : "Income";
}

// The list receives only what each row shows (#131): the row view model comes from the pure list-rows module.
function listRow(record: TransactionRecord, filters: TransactionFilters, page: number, today: string, asOf: string, categories: Map<string, ListCategory>): TransactionListRow {
  return transactionListRow(record, {
    href: transactionHref(filters, page, { selected: record.id }),
    today,
    asOf,
    category: record.categoryId ? categories.get(record.categoryId) ?? null : null,
  });
}

// The drawer body for one transaction (#132). The drawer supplies the title, the kicker and the close control.
function TransactionDetails({
  categoryLabel,
  record,
  ownerId,
  filters,
  page,
  timezone,
  today,
  asOf,
  success,
}: {
  record: TransactionRecord;
  ownerId: string;
  filters: TransactionFilters;
  page: number;
  timezone: string | null;
  today: string;
  asOf: string;
  success: string | null;
  // "Food & Drinks › Lunch", or the recorded name (#201).
  categoryLabel: string;
}) {
  const editHref = transactionHref(filters, page, { selected: record.id, editing: true });
  const statusLabel = record.status === "posted" ? "Posted" : record.correctedByTransactionId ? "Voided · corrected" : "Voided";
  const accountMovements = record.accountMovements;
  const hasCorrection = (record.kind === "income" || record.kind === "expense") && record.status === "posted" && record.source === "manual";
  const canShowFx = (record.kind === "income" || record.kind === "expense") && record.amount !== null && record.currencyCode !== null && record.currencyCode !== "JPY";
  const notice = successMessage(success);

  return (
    <div className="transaction-inspector-scroll">
      {notice && <p className={isWarningNotice(success) ? "cat-notice is-warning" : "cat-notice"} role="status">{notice}</p>}

      <div className="transaction-inspector-primary">
        <div className="transaction-inspector-amount-row">
          <p>{record.kind === "transfer" ? "Actual account movements" : record.kind === "balance_adjustment" ? "Signed adjustment amount" : record.kind === "card_settlement" ? "Settlement amount" : "Original currency amount"}</p>
          {/* An entry ahead of its date reads Upcoming, not Posted (#231). */}
          {isUpcoming(record, asOf)
            ? <span className="tx-upcoming-tag">Upcoming</span>
            : <span className={record.status === "posted" ? "transaction-status is-posted" : "transaction-status"}>{statusLabel}</span>}
        </div>
        {record.kind === "transfer" ? (
          <div className="transaction-transfer-amounts">
            <h3>Amounts sent and received</h3>
            <p className="transaction-semantic-note">Excluded from income and spending.</p>
            {accountMovements.map((movement, index) => <p key={`${movement.accountId}-${index}`}><span>{index === 0 ? "Sent" : "Received"} · {movement.accountName}</span><strong>{formatSignedAmount(movement.amount, movement.currencyCode)}</strong></p>)}
          </div>
        ) : record.amount !== null && record.currencyCode !== null ? (
          <p className={record.kind === "income" ? "transaction-inspector-amount is-income" : "transaction-inspector-amount"}>{formatTransactionAmount(record.amount, record.currencyCode, record.kind)}</p>
        ) : <p className="transaction-inspector-amount">Amount unavailable</p>}
      </div>

      <dl className="transaction-inspector-facts">
        <div><dt>Category</dt><dd>{record.kind === "transfer" || record.kind === "balance_adjustment" || record.kind === "card_settlement" ? "Not applicable" : categoryLabel}</dd></div>
          <div><dt>Account / method</dt><dd>{record.kind === "card_settlement" ? `Paid from ${record.fundingAccountName ?? "tracked account"} · one debit in ${record.currencyCode ?? "the account currency"}` : fundingLabel(record)}</dd></div>
          <div><dt>Economic date</dt><dd>{formatTransactionDate(record.occurredOn)}</dd></div>
          <div><dt>{timezone ? `Recorded at · ${timezone}` : "Recorded at"}</dt><dd>{timezone ? formatRecordingTime(record.recordedAt, timezone) : "Unavailable"}</dd></div>
      </dl>

      {record.note && <section className="transaction-inspector-section"><h3>Note</h3><p className="whitespace-pre-wrap">{record.note}</p></section>}
      {record.kind === "balance_adjustment" && record.adjustmentReason && <section className="transaction-inspector-section"><h3>Adjustment explanation</h3><p>{record.adjustmentReason}</p><p className="transaction-semantic-note">Excluded from income and spending; the opening balance is unchanged.</p></section>}
      {record.kind === "card_settlement" && <p className="transaction-semantic-note transaction-settlement-note">One debit in the selected account currency; excluded from spending.</p>}
      {record.fundingStatus === "credit_card" && <p className="transaction-semantic-note transaction-settlement-note">Credit-card expense · no account movement</p>}
      {record.fundingStatus === "unassigned" && <p className="transaction-semantic-note transaction-settlement-note">Unassigned · no account movement until reconciled.</p>}

      {canShowFx && record.amount !== null && record.currencyCode !== null && (
        <Suspense fallback={<ReportingConversionLoading />} key={record.id}>
          <ReportingConversionSection amount={record.amount} currencyCode={record.currencyCode} history={record.reportingFxHistory} lookupRequested={success === "fx-retry" || success === "fx-changed" || success === "fx-unconfirmed"} occurredOn={record.occurredOn} ownerId={ownerId} returnTo={transactionHref(filters, page)} snapshot={record.reportingFx} timezone={timezone} today={today} transactionId={record.id} transactionStatus={record.status} />
        </Suspense>
      )}

      {(record.correctionReason || record.correctedFromTransactionId || record.correctedByTransactionId) && (
        <section className="transaction-inspector-section transaction-audit-section">
          <h3>Correction audit</h3>
          {record.correctionReason && <p>Reason: {record.correctionReason}</p>}
          {record.correctedFromTransactionId && <Link data-confirm-discard="true" href={transactionHref(filters, page, { selected: record.correctedFromTransactionId })} scroll={false}>View original transaction</Link>}
          {record.correctedByTransactionId && <Link data-confirm-discard="true" href={transactionHref(filters, page, { selected: record.correctedByTransactionId })} scroll={false}>View replacement transaction</Link>}
        </section>
      )}

      {record.status === "voided" && <section className="transaction-inspector-section transaction-audit-section"><h3>Voiding audit</h3><p>{record.voidReason ?? "No reason recorded."}</p>{record.voidedAt && timezone && <p className="transaction-audit-meta">Voided {formatRecordingTime(record.voidedAt, timezone)}{record.voidedBy ? " · by owner" : " · actor unavailable"}</p>}<p className="transaction-audit-meta">The original transaction and account entries remain in history. Voided events no longer affect derived balances or reports.</p></section>}

      <footer className="transaction-inspector-actions">
        {hasCorrection && <Link className="transaction-action-secondary" data-confirm-discard="true" href={editHref} scroll={false}>Correct transaction</Link>}
        {record.status === "posted" && <details className="transaction-void-details"><summary>Void transaction</summary><p>Voiding removes the event from derived balances and reports while preserving its audit history. This cannot be undone.</p><VoidTransactionForm returnTo={transactionHref(filters, page)} transactionId={record.id} /></details>}
      </footer>
    </div>
  );
}

// The drawer's title and kicker for the add and correction forms (#132). The form body keeps its own type links.
function createHeading(mode: CreateMode | null, selectedRecord: TransactionRecord | null): { kicker: string; title: string } {
  const editing = mode === null && selectedRecord !== null;
  if (editing) return { kicker: "Correction", title: "Correct transaction" };
  const kind = mode ?? "expense";
  const title = kind === "settlement" ? "Settle a credit card" : kind === "transfer" ? "Transfer between accounts" : kind === "adjustment" ? "Adjust account balance" : kind === "income" ? "Add income" : "Add expense";
  return { kicker: "New transaction", title };
}

function TransactionCreateInspector({
  accountDisplays,
  categoriesSetUp,
  mode,
  selectedRecord,
  setup,
  filters,
  page,
  startOn,
  timezone,
}: {
  accountDisplays: AccountDisplays;
  categoriesSetUp: boolean;
  mode: CreateMode | null;
  selectedRecord: TransactionRecord | null;
  setup: TransactionSetup | null;
  filters: TransactionFilters;
  page: number;
  // The first day of the future period on screen (#231): a new entry starts there. Null: today.
  startOn: string | null;
  timezone: string;
}) {
  const editing = mode === null && selectedRecord !== null;
  const activeAccounts = setup?.accounts.filter((account) => account.status === "active") ?? [];
  const activeMethods = setup?.paymentMethods.filter((method) => {
    if (method.archivedAt !== null) return false;
    if (method.methodKind === "credit_card") return method.linkedAccountId === null;
    return activeAccounts.some((account) => account.id === method.linkedAccountId);
  }) ?? [];
  const createMode = mode ?? "expense";
  const kind: CreateMode = editing
    ? selectedRecord!.kind === "card_settlement" ? "settlement" : selectedRecord!.kind === "balance_adjustment" ? "adjustment" : selectedRecord!.kind
    : createMode;
  const cancelHref = editing && selectedRecord
    ? transactionHref(filters, page, { selected: selectedRecord.id })
    : transactionHref(filters, page);
  const typeHrefs = Object.fromEntries(CREATE_TYPE_OPTIONS.map((option) => [option.value, transactionHref(filters, page, { create: option.value })])) as Record<CreateTypeValue, string>;
  const canEdit = editing && selectedRecord && (selectedRecord.kind === "income" || selectedRecord.kind === "expense") && selectedRecord.status === "posted" && selectedRecord.source === "manual";

  const defaultDate = startOn ?? dateInTimezone(new Date(), timezone);
  return (
    <div className="transaction-inspector-scroll transaction-create-inspector">
      {!editing && <TransactionTypeSelect hrefs={typeHrefs} value={createMode} />}

      {!setup ? (
        <p className="tx-notice" role="alert">Accounts, categories, and payment methods could not be loaded. Try reloading the page.</p>
      ) : editing && !canEdit ? (
        <div className="transaction-inspector-section"><p>This transaction cannot be corrected here. Only posted manual income and expense events can be corrected.</p><Link className="transaction-action-secondary" href={cancelHref} scroll={false}>Return to transaction</Link></div>
      ) : kind === "expense" || kind === "income" ? (
        <>
          {activeAccounts.length === 0 && !editing && <p className="cat-notice">No active account is available. You can record an unassigned event; funded transactions need an active account and payment method.</p>}
          {(() => {
            const transactionKind = (editing ? selectedRecord!.kind : kind) as "expense" | "income";
            const matchingCategories = setup.categories.filter((category) => category.kind === transactionKind && category.archivedAt === null);
            const methodChoices = activeMethods.filter((method) => {
              if (transactionKind === "income") return method.methodKind !== "credit_card";
              if (method.methodKind === "credit_card") return true;
              const linked = activeAccounts.find((account) => account.id === method.linkedAccountId)?.accountKind;
              return linked !== "investment" && linked !== "gold";
            });
            const defaultMethod = methodChoices.find((method) => method.methodKind === "cash") ?? methodChoices.find((method) => method.methodKind === "debit_card") ?? methodChoices.find((method) => method.methodKind !== "credit_card") ?? methodChoices[0];
            const defaultAccount = activeAccounts.find((account) => account.id === defaultMethod?.linkedAccountId);
            const initialValues = editing && selectedRecord ? {
              transactionKind,
              amount: selectedRecord.amount ?? "",
              currencyCode: selectedRecord.currencyCode ?? "JPY",
              occurredOn: selectedRecord.occurredOn,
              categoryId: selectedRecord.categoryId ?? "",
              paymentMethodId: selectedRecord.paymentMethodId ?? "",
              merchant: selectedRecord.merchant ?? "",
              note: selectedRecord.note ?? "",
            } : {
              transactionKind,
              currencyCode: defaultAccount?.currencyCode ?? "JPY",
              occurredOn: defaultDate,
              categoryId: "",
              paymentMethodId: defaultMethod?.id ?? "",
            };
            const paymentMethods = methodChoices.map((method) => {
              const account = activeAccounts.find((candidate) => candidate.id === method.linkedAccountId);
              return { ...method, accountName: account?.name ?? null, accountCurrency: account?.currencyCode ?? null, accountKind: account?.accountKind ?? null };
            });
            const setupLinks = (
              <div className="transaction-setup-links" key="manage-links">
                <Link className="transaction-setup-link" data-confirm-discard="true" href="/categories">Manage categories</Link>
                <Link className="transaction-setup-link" data-confirm-discard="true" href="/settings#transactions">Manage payment methods</Link>
              </div>
            );
            // The mockup keeps the form under the notice; the empty category select stops a save until a category exists.
            return (
              <>
                {matchingCategories.length === 0 && (
                  <div className="cat-notice"><h3>Add an {transactionKind} category first</h3><Link data-confirm-discard="true" href="/categories?create=category">Create a category</Link></div>
                )}
              <TransactionForm
                accountDisplays={accountDisplays}
                action={editing ? correctTransactionAction : createTransactionAction}
                categories={setup.categories}
                categoriesSetUp={categoriesSetUp}
                correcting={editing}
                currencies={supportedCurrencies()}
                defaultDate={defaultDate}
                idempotencyKey={randomUUID()}
                initialValues={initialValues}
                key={editing ? `correct-${selectedRecord!.id}` : createMode}
                paymentMethods={paymentMethods}
                cancelHref={cancelHref}
                setupLinks={setupLinks}
                returnTo={transactionHref(filters, page)}
                transactionId={editing ? selectedRecord!.id : undefined}
              />
              </>
            );
          })()}
        </>
      ) : kind === "transfer" ? (
        <AccountMovementForm accountDisplays={accountDisplays} action={postAccountTransferAction} accounts={activeAccounts} cancelHref={cancelHref} defaultDate={defaultDate} idempotencyKey={randomUUID()} mode="transfer" returnTo={transactionHref(filters, page)} />
      ) : kind === "settlement" ? (
        <>
          <p className="transaction-semantic-note">Faylo does not track outstanding card balances.</p>
          <CardSettlementForm accountDisplays={accountDisplays} action={recordCardSettlementAction} accounts={activeAccounts.filter((account) => account.accountKind === "bank" || account.accountKind === "cash")} cancelHref={cancelHref} creditCards={activeMethods.filter((method) => method.methodKind === "credit_card")} defaultDate={defaultDate} idempotencyKey={randomUUID()} returnTo={transactionHref(filters, page)} />
        </>
      ) : (
        <AccountMovementForm accountDisplays={accountDisplays} action={postBalanceAdjustmentAction} accounts={activeAccounts} cancelHref={cancelHref} defaultDate={defaultDate} idempotencyKey={randomUUID()} mode="adjustment" returnTo={transactionHref(filters, page)} />
      )}
    </div>
  );
}

const PERIOD_KEY_PARAMETER = /^\d{4}-(0[1-9]|1[0-2])$/;

// The filters the period picker keeps when it submits: everything except the From/To range it sets.
function periodPickerHiddenFields(filters: TransactionFilters): Record<string, string> {
  const fields: Record<string, string> = {};
  if (filters.search) fields.q = filters.search;
  if (filters.kind !== "all") fields.kind = filters.kind;
  if (isStatusFiltered(filters.status)) fields.status = filters.status;
  if (filters.categoryId) fields.category = filters.categoryId;
  if (filters.accountId) fields.account = filters.accountId;
  if (filters.missingJpyConversion) fields.missingJpy = "1";
  return fields;
}

// The top-bar search applies its text and keeps the other filters (#131). The period range is kept as the list shows it.
function searchHiddenFields(filters: TransactionFilters): Record<string, string> {
  const fields: Record<string, string> = {};
  if (filters.kind !== "all") fields.kind = filters.kind;
  if (isStatusFiltered(filters.status)) fields.status = filters.status;
  if (filters.occurredFrom) fields.from = filters.occurredFrom;
  if (filters.occurredThrough) fields.to = filters.occurredThrough;
  if (filters.categoryId) fields.category = filters.categoryId;
  if (filters.accountId) fields.account = filters.accountId;
  if (filters.missingJpyConversion) fields.missingJpy = "1";
  return fields;
}

export async function TransactionWorkspace({ query, owner }: { query: SearchParams; owner: Owner }) {
  const parsedFilters = parseFilters(query);
  const selectedId = scalar(query, "selected") || null;
  const createMode = parseCreateMode(scalar(query, "create"));
  const editing = scalar(query, "edit") === "1" && selectedId !== null;
  const success = parseSuccess(query);
  if (selectedId && !validateTransactionId(selectedId)) notFound();
  if (selectedId && createMode) notFound();

  const periodParameter = scalar(query, "period");
  const pickedKey = PERIOD_KEY_PARAMETER.test(periodParameter) ? `${periodParameter}-01` : null;
  const today = tokyoDateToday();
  const asOf = new Date().toISOString();
  const needsSetup = createMode !== null || editing;
  const needsTimezone = needsSetup || selectedId !== null;
  const timezonePromise: Promise<string | null> = needsTimezone ? getUserTimezone(owner.id) : Promise.resolve(null);

  // Phase one: the listed periods, a picked period's bounds and the setup queries run together. A picked period that is
  // more than 12 months ahead is refused by the database, so it resolves to null here (#231).
  const [periodsResult, pickedResult, selectedResult, setupResult, timezone, categoriesResult, accountsResult, categoriesSetUp, chooserValues] = await Promise.all([
    listReportingPeriods(owner.id, 12),
    pickedKey !== null ? getReportingPeriod(owner.id, pickedKey) : Promise.resolve(null),
    selectedId ? listTransactions(owner.id, EMPTY_FILTERS, 1, selectedId) : Promise.resolve(null),
    needsSetup ? listTransactionSetup(owner.id) : Promise.resolve(null),
    timezonePromise,
    // The category icons and parents for the list rows. A failed read leaves the rows to their name-based icons.
    listCategoryDisplay(owner.id),
    // The account names for the Account filter and its chip. Archived accounts stay listed, so their history can be filtered.
    listAccounts(owner.id),
    // Whether the two-layer setup has run (#201). A failed read (null) keeps the native select.
    needsSetup ? isCategorySetUp(owner.id) : Promise.resolve(false),
    // The tiles and the investment and gold values of the account choosers (#234), only while a form is open.
    needsSetup ? readAccountChooserValues(owner.id, timezonePromise) : Promise.resolve(null),
  ]);
  const categories: Map<string, ListCategory> = categoriesResult.ok ? categoriesResult.value : new Map();
  // The owner's categories and accounts for the Category and Account filters. Archived ones stay selectable, listed after the
  // active ones and marked "(archived)", so older transactions can still be filtered by them.
  // #201: a parent with subcategories reads "All of …" and its subcategories follow it, indented.
  const categoryOptions = categoriesResult.ok
    ? categoryFilterOptions([...categoriesResult.value.entries()].map(([id, category]) => ({ id, ...category })))
    : [];
  const accountOptions = accountsResult.ok
    ? filterOptionList(accountsResult.value.map((account) => ({ id: account.id, label: account.name, archived: account.status === "archived" })))
    : [];
  // A category or account the URL names must be one of the owner's. With a failed lookup nothing can be verified.
  const referenceLookupFailed = (parsedFilters.categoryId !== "" && !categoriesResult.ok)
    || (parsedFilters.accountId !== "" && !accountsResult.ok);
  const periods = periodsResult.ok ? periodsResult.value : [];
  const currentPeriod = periods[0] ?? null;
  // A picked period (?period=YYYY-MM) sets the From/To range to its bounds. Without one, the selected period is the listed
  // period that the From/To range matches exactly, if any.
  const pickedPeriod = pickedKey !== null && pickedResult?.ok ? pickedResult.value : null;
  // Links carry the From/To range, not ?period, so a future period is found again from its range (#231). The upcoming periods are
  // read only for a range that starts after the current period.
  const upcomingResult = pickedKey === null && currentPeriod !== null && parsedFilters.occurredThrough !== "" && parsedFilters.occurredFrom > currentPeriod.endOn
    ? await listUpcomingReportingPeriods(owner.id)
    : null;
  const matchable = upcomingResult?.ok ? upcomingResult.value : periods;
  const selectedPeriod = pickedKey !== null ? pickedPeriod : matchPeriodToRange(matchable, parsedFilters.occurredFrom, parsedFilters.occurredThrough);
  const upcomingPeriod = selectedPeriod !== null && currentPeriod !== null && selectedPeriod.periodKey > currentPeriod.periodKey ? selectedPeriod : null;
  // The From/To range of a picked period is what the list and paging use. Paging and inspector links are built from these
  // filters, which carry the range but not ?period, so an older period that is not in the recent list keeps its range
  // after paging while its totals row disappears: the totals only appear when the range matches a listed period.
  const filters: TransactionFilters = pickedPeriod !== null
    ? { ...parsedFilters, occurredFrom: pickedPeriod.startOn, occurredThrough: pickedPeriod.endOn }
    : parsedFilters;
  // Owner decision 14 (#196): a chosen period is the control's, not a filter. Its dates are not shown as a chip, counted, or
  // cleared; only custom From/To dates are. This changes presentation only: the list, the totals and the queries use `filters`.
  const chipFilters: TransactionFilters = pickedPeriod !== null ? { ...filters, occurredFrom: "", occurredThrough: "" } : filters;

  const page = parsePageParam(scalar(query, "page"));
  // A category or account the URL names but the owner does not have: the list is withheld, with its own message.
  const unavailableReference = categoriesResult.ok && accountsResult.ok ? unknownFilterReferenceKind(filters, {
    categoryIds: new Set(categories.keys()),
    accountIds: new Set(accountsResult.ok ? accountsResult.value.map((account) => account.id) : []),
  }) : null;
  const invalidDateOrSearch = filters.search.length > 120
    || (filters.occurredFrom !== "" && !isValidTransactionDate(filters.occurredFrom))
    || (filters.occurredThrough !== "" && !isValidTransactionDate(filters.occurredThrough))
    || Boolean(filters.occurredFrom && filters.occurredThrough && filters.occurredFrom > filters.occurredThrough);
  const invalidFilters = invalidDateOrSearch || unavailableReference !== null;

  // Phase two: the history list needs the range the filters resolved to, and the totals need the selected period.
  // Neither the default (posted only) nor All statuses narrows the list; Voided does (#281).
  const narrowed = Boolean(filters.search || filters.kind !== "all" || filters.status === "voided" || filters.categoryId || filters.accountId || filters.missingJpyConversion);
  // The earliest period the period control reaches (#196), from the owner's earliest transaction.
  const earliestPromise = currentPeriod === null ? Promise.resolve(null) : listEarliestPeriodKey(owner.id, currentPeriod);
  // The period start day for the control's note (#196), read in this batch.
  const periodSettingsPromise = getReportingPeriodSettings(owner.id);
  const [requestedHistoryResult, periodTotalsResult, rangeResult, earliestResult, periodSettingsResult, hiddenVoidedResult] = await Promise.all([
    invalidFilters || referenceLookupFailed ? Promise.resolve(null) : listTransactions(owner.id, filters, page, null, TRANSACTION_LIST_PAGE_SIZE),
    // The same monthly rows as the Dashboard Monthly summary, so the two agree for one period.
    selectedPeriod !== null ? listMonthlyDashboardTotals(owner.id, selectedPeriod.periodKey, 1) : Promise.resolve(null),
    // "Showing N of M" counts the period range alone, so the total is read with the other filters cleared.
    narrowed && !invalidFilters
      ? listTransactions(owner.id, { ...EMPTY_FILTERS, status: countedRangeStatus(filters.status), occurredFrom: filters.occurredFrom, occurredThrough: filters.occurredThrough }, 1, null, TRANSACTION_LIST_PAGE_SIZE)
      : Promise.resolve(null),
    earliestPromise,
    periodSettingsPromise,
    // How many voided entries the default leaves out (#281): a one-row read of the same filters, for its total only. Entries
    // without a JPY rate are posted ones, so that filter hides nothing.
    filters.status === "posted" && !filters.missingJpyConversion && !invalidFilters && !referenceLookupFailed
      ? listTransactions(owner.id, { ...filters, status: "voided" }, 1, null, 1)
      : Promise.resolve(null),
  ]);
  const totalInRange = rangeResult?.ok ? rangeResult.value.totalCount : null;
  const periodCashFlowResult = selectedPeriod !== null && periodTotalsResult?.ok
    ? periodCashFlow(periodTotalsResult.value, selectedPeriod.periodKey)
    : null;
  const periodTotals = periodCashFlowResult === null ? null : {
    summary: periodCashFlowResult.summary,
    coverageStatus: periodCashFlowResult.coverageStatus,
    sides: {
      income: { posted: periodCashFlowResult.income?.includedTransactionCount ?? 0, missing: periodCashFlowResult.income?.unresolvedTransactionCount ?? 0 },
      expense: { posted: periodCashFlowResult.expense?.includedTransactionCount ?? 0, missing: periodCashFlowResult.expense?.unresolvedTransactionCount ?? 0 },
    },
  };
  if (selectedId && selectedResult?.ok && selectedResult.value.rows.length === 0) notFound();
  // A page past the last one comes back empty, and its total is then unknown. The total is read from page 1 and the last
  // page is shown instead (#161). If that read fails, the page stays as requested with Previous and Next only.
  const pastLastPage = !invalidFilters && page > 1 && requestedHistoryResult?.ok === true && requestedHistoryResult.value.rows.length === 0;
  const firstPageResult = pastLastPage ? await listTransactions(owner.id, filters, 1, null, TRANSACTION_LIST_PAGE_SIZE) : null;
  const lastPageCount = firstPageResult?.ok ? pageCount(firstPageResult.value.totalCount, TRANSACTION_LIST_PAGE_SIZE) : null;
  const effectivePage = pastLastPage && lastPageCount !== null ? clampPage(page, lastPageCount) : page;
  const historyResult = effectivePage === page
    ? requestedHistoryResult
    : effectivePage === 1
      ? firstPageResult
      : await listTransactions(owner.id, filters, effectivePage, null, TRANSACTION_LIST_PAGE_SIZE);
  const history = historyResult?.ok ? historyResult.value : null;
  // Shown only beside a list that loaded; without a count the line is left out, never guessed (#281).
  const hiddenVoided = history !== null && hiddenVoidedResult?.ok ? hiddenVoidedLabel(hiddenVoidedResult.value.totalCount) : null;
  // Show keeps the search, every other filter and the chosen period.
  const showVoidedHref = `${transactionHref({ ...chipFilters, status: "all" }, 1)}${pickedPeriod !== null ? `&period=${encodeURIComponent(periodParameter)}` : ""}`;
  // The page count is known whenever the history loaded, except past the last page when the total read failed.
  const pageTotal = history !== null && !(pastLastPage && lastPageCount === null) ? pageCount(history.totalCount, TRANSACTION_LIST_PAGE_SIZE) : null;
  const pagerItems = pageTotal !== null && pageTotal > 1 ? pageItems(effectivePage, pageTotal) : null;
  const selectedRecord = selectedResult?.ok ? selectedResult.value.rows[0] ?? null : null;
  const setup = setupResult?.ok ? setupResult.value : null;
  const accountDisplays: AccountDisplays = setup !== null && chooserValues !== null
    ? buildAccountDisplays({ accounts: setup.accounts.filter((account) => account.status === "active"), ...chooserValues, today: dateInTimezone(new Date(), timezone ?? "Asia/Tokyo") })
    : {};
  const cookieStore = await cookies();
  const amountsHidden = amountsHiddenFromCookie(cookieStore.get(AMOUNT_VISIBILITY_COOKIE)?.value);
  const isCreating = createMode !== null;
  const inspectorOpen = Boolean(selectedId || isCreating);
  const addHref = transactionHref(filters, effectivePage, { create: "expense" });
  const hasActiveFilters = Boolean(chipFilters.search || chipFilters.kind !== "all" || chipFilters.status === "voided" || chipFilters.occurredFrom || chipFilters.occurredThrough || chipFilters.categoryId || chipFilters.accountId || chipFilters.missingJpyConversion);
  // Only the list's own state carries a just-resolved row: a Missing JPY conversion list redirected here after a save.
  const resolvedId = filters.missingJpyConversion && selectedId && (success === "fx-suggested" || success === "fx-updated") ? selectedId : null;
  const summary = (
    <TransactionPeriodTotals
      filterNote={periodTotalsFilterNote(parsedFilters)}
      missingHref={transactionHref({ ...filters, missingJpyConversion: true }, 1)}
      selected={selectedPeriod}
      totals={periodTotals}
      totalsUnavailable={selectedPeriod !== null && periodTotals === null}
      upcoming={upcomingPeriod !== null}
    />
  );
  const picker = (
    <TransactionPeriodPicker
      currentPeriodKey={currentPeriod?.periodKey ?? null}
      customRange={selectedPeriod === null && (parsedFilters.occurredFrom !== "" || parsedFilters.occurredThrough !== "")}
      earliestKey={earliestResult !== null && earliestResult.ok ? earliestResult.value : null}
      hiddenFields={periodPickerHiddenFields(parsedFilters)}
      periodStartDay={periodSettingsResult.ok ? periodSettingsResult.value.startDay : null}
      selected={selectedPeriod}
    />
  );
  // The chip names of the applied category and account. A null name is an id the owner does not have (the page is invalid then).
  // Chips name the category and account without the "(archived)" mark. An id the owner does not have has no name.
  const categoryChipName = filters.categoryId ? categories.get(filters.categoryId) ? filterCategoryLabel(categories.get(filters.categoryId)!) : null : undefined;
  const accountChipName = filters.accountId ? accountsResult.ok ? accountsResult.value.find((account) => account.id === filters.accountId)?.name ?? null : null : undefined;
  const filterToolbar = (
    <TransactionFilterToolbar
      accountOptions={accountOptions}
      categoryOptions={categoryOptions}
      chipNames={{ category: categoryChipName, account: accountChipName }}
      nestedCategories={categoriesResult.ok && [...categoriesResult.value.values()].some((category) => category.parentId !== null)}
      createMode={createMode}
      filters={chipFilters}
      key={`${selectedId ?? ""}|${createMode ?? ""}`}
      period={pickedPeriod !== null ? periodParameter : null}
    />
  );
  // A chosen period is kept by Clear search and Clear all: they clear the search, the filters and custom dates (#195, P-039).
  const clearedHref = pickedPeriod !== null ? `/transactions?period=${encodeURIComponent(periodParameter)}` : "/transactions";
  const list = (
    <TransactionList
      alerts={(
        <>
          {invalidDateOrSearch && <p className="tx-notice" role="alert">Search or date range is invalid. Use real calendar dates and keep the start date on or before the end date.</p>}
          {!invalidDateOrSearch && unavailableReference !== null && <p className="tx-notice" role="alert">{unavailableFilterMessage(unavailableReference)}</p>}
          {!invalidFilters && history === null && <div className="tx-notice" role="alert"><p>Transactions could not be loaded. Your data has not changed.</p><Link className="tx-notice-retry" href={transactionHref(filters, effectivePage)} scroll={false}>Try again</Link></div>}
        </>
      )}
      count={history ? history.totalCount : null}
      hiddenVoided={hiddenVoided}
      showVoidedHref={showVoidedHref}
      emptyState={history ? (
        <div className="tx-empty">
          {/* #195 (P-039): an empty search names the search; its way out is Clear search, or Clear all when other filters are on. */}
          <h2>{filters.search !== "" ? `No transactions match “${filters.search}”` : hasActiveFilters ? "No matching transactions" : hiddenVoided !== null ? "No posted transactions" : "No transactions yet"}</h2>
          {filters.search !== "" && (() => {
            const otherFilters = chipFilters.kind !== "all" || isStatusFiltered(chipFilters.status) || chipFilters.occurredFrom !== "" || chipFilters.occurredThrough !== "" || chipFilters.categoryId !== "" || chipFilters.accountId !== "" || chipFilters.missingJpyConversion;
            return (
              <>
                {!otherFilters && <p>Clear the search to see all transactions in this period.</p>}
                <div className="tx-empty-links">
                  {otherFilters
                    ? <Link data-confirm-discard="true" href={clearedHref} scroll={false}>Clear all</Link>
                    : <Link data-confirm-discard="true" href={clearedHref} scroll={false}>Clear search</Link>}
                </div>
              </>
            );
          })()}
          {filters.search === "" && <p>{hasActiveFilters ? "Change or clear the filters to see other activity." : "Record an income, expense, transfer, or account adjustment."}</p>}
          {!hasActiveFilters && <div className="tx-empty-links"><Link data-confirm-discard="true" href={transactionHref(filters, effectivePage, { create: "transfer" })} scroll={false}>Transfer</Link><Link data-confirm-discard="true" href={transactionHref(filters, effectivePage, { create: "adjustment" })} scroll={false}>Adjust balance</Link></div>}
        </div>
      ) : null}
      pagination={history && (pagerItems !== null || history.hasPrevious || history.hasMore) ? (
        <TransactionPager
          count={pageTotal}
          current={effectivePage}
          items={pagerItems?.map((item) => item.type === "page" ? { ...item, href: transactionHref(filters, item.page) } : item) ?? null}
          nextHref={history.hasMore ? transactionHref(filters, effectivePage + 1) : null}
          previousHref={effectivePage > 1 && (pagerItems !== null || history.hasPrevious) ? transactionHref(filters, effectivePage - 1) : null}
        />
      ) : null}
      page={effectivePage}
      showing={history && pageTotal !== null && pageTotal > 1 ? pageSpan(effectivePage, TRANSACTION_LIST_PAGE_SIZE, history.rows.length) : null}
      resolvedId={resolvedId}
      rows={history ? history.rows.map((record) => listRow(record, filters, effectivePage, today, asOf, categories)) : []}
      scope={transactionHref(filters, effectivePage)}
      selectedId={selectedId}
      summary={summary}
      picker={picker}
      filters={filterToolbar}
      totalInRange={totalInRange}
    />
  );
  // The details, the add form and the correction form open in one drawer (#132). Closing returns to the list, or to the
  // transaction from a correction form, as the side inspector did.
  const createTitles = createHeading(isCreating ? createMode : null, selectedRecord);
  const drawerClose = editing && selectedId ? transactionHref(filters, effectivePage, { selected: selectedId }) : transactionHref(filters, effectivePage);
  const drawerHeading = isCreating || editing
    ? createTitles
    : selectedId && selectedRecord
      ? { kicker: `${eventLabel(selectedRecord)} · ${formatTransactionDate(selectedRecord.occurredOn)}`, title: transactionTitle(selectedRecord) }
      : selectedId
        ? { kicker: "", title: "Transaction unavailable" }
        : { kicker: "", title: "Transaction details" };
  const drawerBody = isCreating || editing
    ? <AmountVisibilityRoot initialHidden={amountsHidden}><TransactionCreateInspector accountDisplays={accountDisplays} categoriesSetUp={categoriesSetUp === true} mode={isCreating ? createMode : null} selectedRecord={selectedRecord} setup={setup} filters={filters} page={effectivePage} startOn={upcomingPeriod?.startOn ?? null} timezone={timezone ?? "Asia/Tokyo"} /></AmountVisibilityRoot>
    : selectedId && selectedRecord
      ? <TransactionDetails categoryLabel={recordCategoryPath(selectedRecord, categories.get(selectedRecord.categoryId ?? "") ?? null)} record={selectedRecord} filters={filters} ownerId={owner.id} page={effectivePage} timezone={timezone} today={today} asOf={asOf} success={success} />
      : selectedId
        ? <div className="transaction-inspector-unavailable"><p>Faylo could not load this transaction.</p><Link aria-label="Back to transactions" className="transaction-inspector-unavailable-link" href={transactionHref(filters, effectivePage)} scroll={false}>Back to transactions</Link></div>
        : null;
  const selectedTile = selectedId && selectedRecord && !isCreating && !editing
    ? <TransactionTile tile={listRow(selectedRecord, filters, effectivePage, today, asOf, categories).tile} />
    : undefined;
  const drawer = (
    <TransactionDrawer closeHref={drawerClose} kicker={drawerHeading.kicker || undefined} leading={selectedTile} open={inspectorOpen} size={isCreating || editing ? "form" : "default"} title={drawerHeading.title}>
      {drawerBody}
    </TransactionDrawer>
  );

  return (
    <AppShell activeSection="transactions" addTransactionHref={addHref} search={{ query: filters.search, hiddenFields: searchHiddenFields(filters) }} wide>
      <MasterDetailFrame className="transactions-frame" inspector={drawer} inspectorOpen={inspectorOpen} list={list} listLabel="Transaction list" />
    </AppShell>
  );
}


