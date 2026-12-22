import { randomUUID } from "node:crypto";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { AppShell, Icon } from "@/components/app-shell";
import { MasterDetailFrame } from "@/components/master-detail-frame";
import { AccountMovementForm } from "@/components/transactions/account-movement-form";
import { CardSettlementForm } from "@/components/transactions/card-settlement-form";
import { ReportingConversionLoading, ReportingConversionSection } from "@/components/transactions/reporting-conversion-section";
import { TransactionFilterToolbar } from "@/components/transactions/transaction-filter-toolbar";
import { TransactionPeriodBar } from "@/components/transactions/transaction-period-bar";
import { TransactionForm } from "@/components/transactions/transaction-form";
import { TransactionList, type TransactionListRow } from "@/components/transactions/transaction-list";
import { VoidTransactionForm } from "@/components/transactions/void-transaction-form";
import { supportedCurrencies, formatMoney } from "@/lib/accounts/money";
import { periodLabel } from "@/lib/dashboard/period-label";
import { periodCashFlow, periodTotalsFilterNote, transactionPeriodEmptyLabel } from "@/lib/dashboard/period-totals";
import { getReportingPeriod, listMonthlyDashboardTotals, listReportingPeriods } from "@/lib/dashboard/repository";
import { matchPeriodToRange } from "@/lib/dashboard/reporting-period";
import { dateInTimezone, formatRecordingTime, formatSignedAmount, formatTransactionAmount, formatTransactionDate } from "@/lib/transactions/presentation";
import { tokyoDateToday } from "@/lib/transactions/fx-types";
import { getUserTimezone, listTransactionSetup, listTransactions, type TransactionFilters, type TransactionRecord, type TransactionSetup } from "@/lib/transactions/repository";
import { isValidTransactionDate, validateTransactionId, type TransactionEventKind, type TransactionStatus } from "@/lib/transactions/validation";
import { postAccountTransferAction, postBalanceAdjustmentAction, recordCardSettlementAction, createTransactionAction, correctTransactionAction } from "@/app/transactions/actions";

const EMPTY_FILTERS: TransactionFilters = {
  search: "",
  kind: "all",
  status: "all",
  occurredFrom: "",
  occurredThrough: "",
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
  if (filters.status !== "all") query.set("status", filters.status);
  if (filters.occurredFrom) query.set("from", filters.occurredFrom);
  if (filters.occurredThrough) query.set("to", filters.occurredThrough);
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
  const requestedStatus = scalar(query, "status");
  return {
    search: scalar(query, "q").trim(),
    kind: requestedKind === "income" || requestedKind === "expense" || requestedKind === "card_settlement"
      || requestedKind === "transfer" || requestedKind === "balance_adjustment" ? requestedKind as TransactionEventKind : "all",
    status: requestedStatus === "posted" || requestedStatus === "voided" ? requestedStatus as TransactionStatus : "all",
    occurredFrom: scalar(query, "from"),
    occurredThrough: scalar(query, "to"),
    missingJpyConversion: scalar(query, "missingJpy") === "1",
  };
}

function parseCreateMode(value: string): CreateMode | null {
  return CREATE_MODES.includes(value as CreateMode) ? value as CreateMode : null;
}

const FX_NOTICE_VALUES = ["updated", "retry", "suggested", "changed", "unconfirmed", "already", "not-applicable", "save-failed"];

function parseSuccess(query: SearchParams): string | null {
  const notice = scalar(query, "notice");
  if (["created", "settled", "transferred", "adjusted", "corrected", "voided"].includes(notice)) return notice;
  const fx = scalar(query, "fx");
  return FX_NOTICE_VALUES.includes(fx) ? `fx-${fx}` : null;
}

function transactionTitle(record: TransactionRecord): string {
  if (record.kind === "transfer") {
    const [source, destination] = record.accountMovements;
    return source && destination ? `${source.accountName} → ${destination.accountName}` : "Own-account transfer";
  }
  if (record.kind === "balance_adjustment") return "Balance adjustment";
  return record.merchant ?? record.categoryName;
}

function fundingLabel(record: TransactionRecord): string {
  if (record.kind === "card_settlement") return `Paid from ${record.fundingAccountName ?? "tracked account"} · ${record.paymentMethodName ?? "credit card"}`;
  if (record.kind === "transfer") {
    const [source, destination] = record.accountMovements;
    return source && destination ? `${source.accountName} → ${destination.accountName}` : "Two account movements";
  }
  if (record.kind === "balance_adjustment") return record.accountMovements[0]?.accountName ?? "Tracked account";
  if (record.fundingStatus === "unassigned") return "Unassigned · reconcile";
  if (record.fundingStatus === "credit_card") return `${record.paymentMethodName ?? "Credit card"} · no card balance tracked`;
  return `${record.fundingAccountName ?? "Tracked account"}${record.paymentMethodName ? ` · ${record.paymentMethodName}` : ""}`;
}

function reportingFxText(record: TransactionRecord, today: string): string | null {
  if ((record.kind !== "income" && record.kind !== "expense") || !record.currencyCode || record.currencyCode === "JPY") return null;
  if (record.reportingFx?.status === "resolved" && record.reportingFx.convertedAmountJpy !== null) {
    return `JPY reference · ${formatMoney(record.reportingFx.convertedAmountJpy, "JPY")}`;
  }
  if (record.occurredOn > today) return "JPY conversion pending";
  if (record.reportingFx?.status === "unavailable") return "JPY conversion unavailable";
  return "JPY conversion unresolved";
}

function eventLabel(record: TransactionRecord): string {
  if (record.kind === "balance_adjustment") return "Balance adjustment";
  if (record.kind === "card_settlement") return "Card settlement";
  if (record.kind === "transfer") return "Own-account transfer";
  return record.kind === "expense" ? "Expense" : "Income";
}

// Notices where the rate was not saved are warnings. A saved rate, a lookup-only retry and other notices stay success-toned.
const NOTHING_SAVED_NOTICES = new Set(["fx-changed", "fx-unconfirmed", "fx-already", "fx-not-applicable", "fx-save-failed"]);

function successMessage(success: string | null): string | null {
  switch (success) {
    case "created": return "Transaction posted. The native amount and economic date are unchanged.";
    case "settled": return "Card settlement recorded. The selected account balance reflects it from the payment date; spending totals are unchanged.";
    case "transferred": return "Transfer posted. Both actual account movements are recorded; income and spending totals are unchanged.";
    case "adjusted": return "Balance adjustment posted with its explanation. The opening balance remains unchanged.";
    case "corrected": return "Correction saved. The original remains in history as a voided event.";
    case "voided": return "Transaction voided. Its audit details remain in history.";
    case "fx-updated": return "Manual reporting rate saved as a new immutable FX revision. The native transaction is unchanged.";
    case "fx-retry": return "Historical lookup retried. Nothing was saved; the native amount remains unchanged.";
    case "fx-suggested": return "Suggested rate saved as an automatic Frankfurter reporting rate. The native transaction is unchanged.";
    case "fx-changed": return "Frankfurter's rate changed before you confirmed, so nothing was saved. Review the new suggested rate below.";
    case "fx-unconfirmed": return "Couldn't confirm the rate with Frankfurter. Nothing was saved.";
    case "fx-already": return "This transaction already has a rate. Nothing was saved.";
    case "fx-not-applicable": return "This transaction no longer needs a suggested rate. Nothing was saved.";
    case "fx-save-failed": return "Couldn't save the rate. Nothing was saved.";
    default: return null;
  }
}

// The list receives only what each row shows; the client list keeps just-resolved rows in place.
function listRow(record: TransactionRecord, filters: TransactionFilters, page: number, today: string): TransactionListRow {
  const amountLines = record.kind === "transfer"
    ? record.accountMovements.map((movement, index) => `${index === 0 ? "Sent" : "Received"} ${formatSignedAmount(movement.amount, movement.currencyCode)}`)
    : record.amount !== null && record.currencyCode !== null
      ? [formatTransactionAmount(record.amount, record.currencyCode, record.kind)]
      : [];
  return {
    id: record.id,
    href: transactionHref(filters, page, { selected: record.id }),
    dateLabel: formatTransactionDate(record.occurredOn),
    occurredOn: record.occurredOn,
    title: transactionTitle(record),
    subtitle: `${record.categoryName}${record.categoryName && " · "}${fundingLabel(record)}`,
    statusLabel: record.status === "posted" ? "Posted" : record.correctedByTransactionId ? "Voided · corrected" : "Voided",
    reportingText: reportingFxText(record, today),
    amountLines,
    income: record.kind === "income",
  };
}

function TransactionInspector({
  record,
  ownerId,
  filters,
  page,
  timezone,
  today,
  success,
}: {
  record: TransactionRecord | null;
  ownerId: string;
  filters: TransactionFilters;
  page: number;
  timezone: string | null;
  today: string;
  success: string | null;
}) {
  if (!record) {
    return <div className="transaction-inspector-empty"><div className="transaction-inspector-empty-mark"><Icon className="size-5" name="activity" /></div><p>Transaction details</p><h2 tabIndex={-1} data-inspector-heading>Select a transaction</h2><span>Choose a row to review its account impact and history.</span></div>;
  }

  const closeHref = transactionHref(filters, page);
  const editHref = transactionHref(filters, page, { selected: record.id, editing: true });
  const title = transactionTitle(record);
  const statusLabel = record.status === "posted" ? "Posted" : record.correctedByTransactionId ? "Voided · corrected" : "Voided";
  const accountMovements = record.accountMovements;
  const hasCorrection = (record.kind === "income" || record.kind === "expense") && record.status === "posted" && record.source === "manual";
  const canShowFx = (record.kind === "income" || record.kind === "expense") && record.amount !== null && record.currencyCode !== null && record.currencyCode !== "JPY";

  return (
    <div className="transaction-inspector-scroll">
      <Link aria-label="Back to transactions" className="transaction-inspector-back" data-confirm-discard="true" href={closeHref} scroll={false}>
        <svg aria-hidden="true" fill="none" viewBox="0 0 24 24"><path d="m15 6-6 6 6 6" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" /></svg>
        Back
      </Link>
      <header className="transaction-inspector-header">
        <div className="transaction-inspector-heading">
          <p>{eventLabel(record)}<span aria-hidden="true"> · </span>{formatTransactionDate(record.occurredOn)}</p>
          <h2 tabIndex={-1} data-inspector-heading>{title}</h2>
        </div>
        <Link aria-label="Close transaction inspector" className="transaction-inspector-close" data-confirm-discard="true" href={closeHref} scroll={false}>
          <svg aria-hidden="true" fill="none" viewBox="0 0 24 24"><path d="m6 6 12 12M18 6 6 18" stroke="currentColor" strokeLinecap="round" strokeWidth="1.8" /></svg>
        </Link>
      </header>

      {successMessage(success) && <p className={success && NOTHING_SAVED_NOTICES.has(success) ? "transaction-success-note is-warning" : "transaction-success-note"} role="status">{successMessage(success)}</p>}

      <div className="transaction-inspector-primary">
        <div className="transaction-inspector-amount-row">
          <p>{record.kind === "transfer" ? "Actual account movements" : record.kind === "balance_adjustment" ? "Signed adjustment amount" : record.kind === "card_settlement" ? "Settlement amount" : "Original currency amount"}</p>
          <span className={record.status === "posted" ? "transaction-status is-posted" : "transaction-status"}>{statusLabel}</span>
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
        <div><dt>Category</dt><dd>{record.kind === "transfer" || record.kind === "balance_adjustment" || record.kind === "card_settlement" ? "Not applicable" : record.categoryName}</dd></div>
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

function TransactionCreateInspector({
  mode,
  selectedRecord,
  setup,
  filters,
  page,
  timezone,
}: {
  mode: CreateMode | null;
  selectedRecord: TransactionRecord | null;
  setup: TransactionSetup | null;
  filters: TransactionFilters;
  page: number;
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
  const canEdit = editing && selectedRecord && (selectedRecord.kind === "income" || selectedRecord.kind === "expense") && selectedRecord.status === "posted" && selectedRecord.source === "manual";

  return (
    <div className="transaction-inspector-scroll transaction-create-inspector">
      <header className="transaction-create-header">
        <div>
          <p>{editing ? "Correction" : "New transaction"}</p>
          <h2 tabIndex={-1} data-inspector-heading>{editing ? "Correct transaction" : kind === "settlement" ? "Settle a credit card" : kind === "transfer" ? "Transfer between accounts" : kind === "adjustment" ? "Adjust account balance" : kind === "income" ? "Add income" : "Add expense"}</h2>
        </div>
        <Link aria-label="Close transaction inspector" className="transaction-inspector-close" data-confirm-discard="true" href={cancelHref} scroll={false}>
          <svg aria-hidden="true" fill="none" viewBox="0 0 24 24"><path d="m6 6 12 12M18 6 6 18" stroke="currentColor" strokeLinecap="round" strokeWidth="1.8" /></svg>
        </Link>
      </header>

      {!editing && <nav aria-label="New transaction type" className="transaction-create-types">
        {CREATE_MODES.map((option) => <Link aria-current={createMode === option ? "page" : undefined} className={createMode === option ? "is-active" : ""} data-confirm-discard="true" href={transactionHref(filters, page, { create: option })} key={option} scroll={false}>{option === "settlement" ? "Card payment" : option === "adjustment" ? "Adjustment" : option.charAt(0).toUpperCase() + option.slice(1)}</Link>)}
      </nav>}

      {!setup ? (
        <p className="transaction-list-alert" role="alert">Accounts, categories, and payment methods are unavailable. Try again after the transaction database migration is deployed.</p>
      ) : editing && !canEdit ? (
        <div className="transaction-inspector-section"><p>This transaction cannot be corrected here. Only posted manual income and expense events can be corrected.</p><Link className="transaction-action-secondary" href={cancelHref} scroll={false}>Return to transaction</Link></div>
      ) : kind === "expense" || kind === "income" ? (
        <>
          {activeAccounts.length === 0 && !editing && <p className="transaction-inline-notice">No active account is available. You can record an unassigned event; funded transactions need an active account and payment method.</p>}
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
              occurredOn: dateInTimezone(new Date(), timezone),
              categoryId: matchingCategories[0]?.id ?? "",
              paymentMethodId: defaultMethod?.id ?? "",
            };
            const paymentMethods = methodChoices.map((method) => {
              const account = activeAccounts.find((candidate) => candidate.id === method.linkedAccountId);
              return { ...method, accountName: account?.name ?? null, accountCurrency: account?.currencyCode ?? null, accountKind: account?.accountKind ?? null };
            });
            return matchingCategories.length === 0 ? (
              <div className="transaction-inline-notice"><h3>Add an {transactionKind} category first</h3><Link data-confirm-discard="true" href="/categories?create=category">Create a category</Link></div>
            ) : (
              <TransactionForm
                action={editing ? correctTransactionAction : createTransactionAction}
                categories={setup.categories}
                correcting={editing}
                currencies={supportedCurrencies()}
                defaultDate={dateInTimezone(new Date(), timezone)}
                idempotencyKey={randomUUID()}
                initialValues={initialValues}
                key={editing ? `correct-${selectedRecord!.id}` : createMode}
                paymentMethods={paymentMethods}
                showKindSelector={false}
                cancelHref={cancelHref}
                returnTo={transactionHref(filters, page)}
                transactionId={editing ? selectedRecord!.id : undefined}
              />
            );
          })()}
        </>
      ) : kind === "transfer" ? (
        <AccountMovementForm action={postAccountTransferAction} accounts={activeAccounts} cancelHref={cancelHref} defaultDate={dateInTimezone(new Date(), timezone)} idempotencyKey={randomUUID()} mode="transfer" returnTo={transactionHref(filters, page)} />
      ) : kind === "settlement" ? (
        <>
          <p className="transaction-semantic-note">Faylo does not track outstanding card balances.</p>
          <CardSettlementForm action={recordCardSettlementAction} accounts={activeAccounts.filter((account) => account.accountKind === "bank" || account.accountKind === "cash")} cancelHref={cancelHref} creditCards={activeMethods.filter((method) => method.methodKind === "credit_card")} defaultDate={dateInTimezone(new Date(), timezone)} idempotencyKey={randomUUID()} returnTo={transactionHref(filters, page)} />
        </>
      ) : (
        <AccountMovementForm action={postBalanceAdjustmentAction} accounts={activeAccounts} cancelHref={cancelHref} defaultDate={dateInTimezone(new Date(), timezone)} idempotencyKey={randomUUID()} mode="adjustment" returnTo={transactionHref(filters, page)} />
      )}
      {kind === "expense" || kind === "income" ? <div className="flex flex-wrap gap-x-4"><Link className="transaction-setup-link" data-confirm-discard="true" href="/categories">Manage categories</Link><Link className="transaction-setup-link" data-confirm-discard="true" href="/settings">Manage payment methods</Link></div> : null}
    </div>
  );
}

const PERIOD_KEY_PARAMETER = /^\d{4}-(0[1-9]|1[0-2])$/;

// The filters the period picker keeps when it submits: everything except the From/To range it sets.
function periodPickerHiddenFields(filters: TransactionFilters): Record<string, string> {
  const fields: Record<string, string> = {};
  if (filters.search) fields.q = filters.search;
  if (filters.kind !== "all") fields.kind = filters.kind;
  if (filters.status !== "all") fields.status = filters.status;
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
  const needsSetup = createMode !== null || editing;
  const needsTimezone = needsSetup || selectedId !== null;

  // Phase one: the listed periods, a picked period's bounds and the setup queries run together. A picked period that is
  // in the future is refused by the database, so it resolves to null here.
  const [periodsResult, pickedResult, selectedResult, setupResult, timezone] = await Promise.all([
    listReportingPeriods(owner.id, 12),
    pickedKey !== null ? getReportingPeriod(owner.id, pickedKey) : Promise.resolve(null),
    selectedId ? listTransactions(owner.id, EMPTY_FILTERS, 1, selectedId) : Promise.resolve(null),
    needsSetup ? listTransactionSetup(owner.id) : Promise.resolve(null),
    needsTimezone ? getUserTimezone(owner.id) : Promise.resolve(null),
  ]);
  const periods = periodsResult.ok ? periodsResult.value : [];
  const currentPeriod = periods[0] ?? null;
  // A picked period (?period=YYYY-MM) sets the From/To range to its bounds. Without one, the selected period is the listed
  // period that the From/To range matches exactly, if any.
  const pickedPeriod = pickedKey !== null && pickedResult?.ok ? pickedResult.value : null;
  const selectedPeriod = pickedKey !== null ? pickedPeriod : matchPeriodToRange(periods, parsedFilters.occurredFrom, parsedFilters.occurredThrough);
  // The From/To range of a picked period is what the list and paging use. Paging and inspector links are built from these
  // filters, which carry the range but not ?period, so an older period that is not in the recent list keeps its range
  // after paging while its totals row disappears: the totals only appear when the range matches a listed period.
  const filters: TransactionFilters = pickedPeriod !== null
    ? { ...parsedFilters, occurredFrom: pickedPeriod.startOn, occurredThrough: pickedPeriod.endOn }
    : parsedFilters;

  const requestedPage = Number(scalar(query, "page") || "1");
  const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 && requestedPage <= 20_000 ? requestedPage : 1;
  const invalidFilters = filters.search.length > 120
    || (filters.occurredFrom !== "" && !isValidTransactionDate(filters.occurredFrom))
    || (filters.occurredThrough !== "" && !isValidTransactionDate(filters.occurredThrough))
    || Boolean(filters.occurredFrom && filters.occurredThrough && filters.occurredFrom > filters.occurredThrough);

  // Phase two: the history list needs the range the filters resolved to, and the totals need the selected period.
  const [requestedHistoryResult, periodTotalsResult] = await Promise.all([
    invalidFilters ? Promise.resolve(null) : listTransactions(owner.id, filters, page),
    // The same monthly rows as the Dashboard Monthly summary, so the two agree for one period.
    selectedPeriod !== null ? listMonthlyDashboardTotals(owner.id, selectedPeriod.periodKey, 1) : Promise.resolve(null),
  ]);
  const periodCashFlowResult = selectedPeriod !== null && periodTotalsResult?.ok
    ? periodCashFlow(periodTotalsResult.value, selectedPeriod.periodKey)
    : null;
  const periodTotals = periodCashFlowResult === null ? null : { summary: periodCashFlowResult.summary, coverageStatus: periodCashFlowResult.coverageStatus };
  if (selectedId && selectedResult?.ok && selectedResult.value.rows.length === 0) notFound();
  const pageFallback = filters.missingJpyConversion
    && page > 1
    && requestedHistoryResult?.ok === true
    && requestedHistoryResult.value.rows.length === 0;
  const effectivePage = pageFallback ? 1 : page;
  const historyResult = pageFallback
    ? await listTransactions(owner.id, filters, effectivePage)
    : requestedHistoryResult;
  const history = historyResult?.ok ? historyResult.value : null;
  const selectedRecord = selectedResult?.ok ? selectedResult.value.rows[0] ?? null : null;
  const setup = setupResult?.ok ? setupResult.value : null;
  const isCreating = createMode !== null;
  const inspectorOpen = Boolean(selectedId || isCreating);
  const addHref = transactionHref(filters, effectivePage, { create: "expense" });
  const hasActiveFilters = Boolean(filters.search || filters.kind !== "all" || filters.status !== "all" || filters.occurredFrom || filters.occurredThrough || filters.missingJpyConversion);
  // Only the list's own state carries a just-resolved row: a Missing JPY conversion list redirected here after a save.
  const resolvedId = filters.missingJpyConversion && selectedId && (success === "fx-suggested" || success === "fx-updated") ? selectedId : null;
  const pagedHistory = history && (history.hasPrevious || history.hasMore) ? history : null;
  const list = (
    <TransactionList
      alerts={(
        <>
          {invalidFilters && <p className="transaction-list-alert" role="alert">Search or date range is invalid. Use real calendar dates and keep the start date on or before the end date.</p>}
          {!invalidFilters && history === null && <p className="transaction-list-alert" role="alert">Transaction history is unavailable. Try again after the transaction-history migration is deployed.</p>}
        </>
      )}
      count={history ? history.totalCount : null}
      emptyState={history ? (
        <div className="transaction-empty-state">
          <span className="transaction-empty-icon"><Icon className="size-[18px]" name="activity" /></span>
          <h2>{hasActiveFilters ? "No matching transactions" : "No transactions yet"}</h2>
          <p>{hasActiveFilters ? "Change or clear the filters to see other activity." : "Record an income, expense, transfer, or account adjustment."}</p>
          {!hasActiveFilters && <div className="transaction-empty-links"><Link data-confirm-discard="true" href={transactionHref(filters, effectivePage, { create: "transfer" })} scroll={false}>Transfer</Link><Link data-confirm-discard="true" href={transactionHref(filters, effectivePage, { create: "adjustment" })} scroll={false}>Adjust balance</Link></div>}
        </div>
      ) : null}
      pageNumber={pagedHistory?.page ?? null}
      pagination={pagedHistory ? (
        <nav aria-label="Transaction history pages" className="transaction-list-pagination">
          {pagedHistory.hasPrevious ? <Link data-confirm-discard="true" href={transactionHref(filters, effectivePage - 1)} scroll={false}>Previous</Link> : <span />}
          {pagedHistory.hasMore ? <Link data-confirm-discard="true" href={transactionHref(filters, effectivePage + 1)} scroll={false}>Next</Link> : <span />}
        </nav>
      ) : null}
      resolvedId={resolvedId}
      rows={history ? history.rows.map((record) => listRow(record, filters, effectivePage, today)) : []}
      scope={transactionHref(filters, effectivePage)}
      selectedId={selectedId}
      toolbar={(
        <>
          <TransactionPeriodBar
            currentPeriodKey={currentPeriod?.periodKey ?? null}
            emptyLabel={transactionPeriodEmptyLabel(selectedPeriod !== null, parsedFilters.occurredFrom !== "" || parsedFilters.occurredThrough !== "")}
            filterNote={periodTotalsFilterNote(parsedFilters)}
            hiddenFields={periodPickerHiddenFields(parsedFilters)}
            periodLabelText={selectedPeriod !== null && currentPeriod !== null ? periodLabel(selectedPeriod, currentPeriod.periodKey) : null}
            periods={periods}
            selected={selectedPeriod}
            totals={periodTotals}
            totalsUnavailable={selectedPeriod !== null && periodTotals === null}
          />
          <TransactionFilterToolbar createMode={createMode} filters={filters} key={`${selectedId ?? ""}|${createMode ?? ""}`} />
        </>
      )}
    />
  );
  const inspector = isCreating || editing
    ? <TransactionCreateInspector mode={isCreating ? createMode : null} selectedRecord={selectedRecord} setup={setup} filters={filters} page={page} timezone={timezone ?? "Asia/Tokyo"} />
      : selectedId && selectedResult && !selectedResult.ok
      ? <div className="transaction-inspector-unavailable"><p>Transaction details</p><h2 tabIndex={-1} data-inspector-heading>Transaction unavailable</h2><span>Faylo could not load this transaction.</span><Link aria-label="Back to transactions" className="transaction-inspector-unavailable-link" href={transactionHref(filters, effectivePage)} scroll={false}>Back to transactions</Link></div>
      : selectedId
        ? <TransactionInspector record={selectedRecord} filters={filters} ownerId={owner.id} page={effectivePage} timezone={timezone} today={today} success={success} />
        : <div className="transaction-inspector-empty"><div className="transaction-inspector-empty-mark"><Icon className="size-5" name="activity" /></div><p>Transaction details</p><h2 tabIndex={-1} data-inspector-heading>Select a transaction</h2><span>Choose a row to review its account impact and history.</span></div>;

  return (
    <AppShell activeSection="transactions" addTransactionHref={addHref} showAddTransaction={!isCreating && !editing}>
      <MasterDetailFrame inspector={inspector} inspectorLabel="Transaction inspector" inspectorOpen={inspectorOpen} list={list} listLabel="Transaction list" />
    </AppShell>
  );
}


