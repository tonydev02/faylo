import { randomUUID } from "node:crypto";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AppShell, Icon } from "@/components/app-shell";
import { MasterDetailFrame } from "@/components/master-detail-frame";
import { AccountMovementForm } from "@/components/transactions/account-movement-form";
import { CardSettlementForm } from "@/components/transactions/card-settlement-form";
import { ReportingFxPanel } from "@/components/transactions/reporting-fx-panel";
import { TransactionFilterToolbar } from "@/components/transactions/transaction-filter-toolbar";
import { TransactionForm } from "@/components/transactions/transaction-form";
import { VoidTransactionForm } from "@/components/transactions/void-transaction-form";
import { supportedCurrencies, formatMoney } from "@/lib/accounts/money";
import { dateInTimezone, formatRecordingTime, formatSignedAmount, formatTransactionAmount, formatTransactionDate } from "@/lib/transactions/presentation";
import { resolveTransactionReportingFx } from "@/lib/transactions/fx-service";
import { tokyoDateToday } from "@/lib/transactions/fx-types";
import { getUserTimezone, listTransactionSetup, listTransactions, type TransactionFilters, type TransactionHistory, type TransactionRecord, type TransactionSetup } from "@/lib/transactions/repository";
import { isValidTransactionDate, validateTransactionId, type TransactionEventKind, type TransactionStatus } from "@/lib/transactions/validation";
import { postAccountTransferAction, postBalanceAdjustmentAction, recordCardSettlementAction, createTransactionAction, correctTransactionAction } from "@/app/transactions/actions";

const EMPTY_FILTERS: TransactionFilters = {
  search: "",
  kind: "all",
  status: "all",
  occurredFrom: "",
  occurredThrough: "",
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
  };
}

function parseCreateMode(value: string): CreateMode | null {
  return CREATE_MODES.includes(value as CreateMode) ? value as CreateMode : null;
}

function parseSuccess(query: SearchParams): string | null {
  const notice = scalar(query, "notice");
  if (["created", "settled", "transferred", "adjusted", "corrected", "voided"].includes(notice)) return notice;
  const fx = scalar(query, "fx");
  return fx === "updated" || fx === "retry" ? `fx-${fx}` : null;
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

function successMessage(success: string | null): string | null {
  switch (success) {
    case "created": return "Transaction posted. The native amount and economic date are unchanged.";
    case "settled": return "Card settlement recorded. The selected account balance reflects it from the payment date; spending totals are unchanged.";
    case "transferred": return "Transfer posted. Both actual account movements are recorded; income and spending totals are unchanged.";
    case "adjusted": return "Balance adjustment posted with its explanation. The opening balance remains unchanged.";
    case "corrected": return "Correction saved. The original remains in history as a voided event.";
    case "voided": return "Transaction voided. Its audit details remain in history.";
    case "fx-updated": return "Manual reporting rate saved as a new immutable FX revision. The native transaction is unchanged.";
    case "fx-retry": return "Historical lookup retried. The native amount remains unchanged.";
    default: return null;
  }
}

function dateGroups(rows: TransactionRecord[]): { date: string; records: TransactionRecord[] }[] {
  const groups: { date: string; records: TransactionRecord[] }[] = [];
  for (const record of rows) {
    const current = groups.at(-1);
    if (current?.date === record.occurredOn) current.records.push(record);
    else groups.push({ date: record.occurredOn, records: [record] });
  }
  return groups;
}

function TransactionList({
  filters,
  history,
  selectedId,
  createMode,
  page,
  today,
  invalidFilters,
}: {
  filters: TransactionFilters;
  history: TransactionHistory | null;
  selectedId: string | null;
  createMode: CreateMode | null;
  page: number;
  today: string;
  invalidFilters: boolean;
}) {
  const hasActiveFilters = Boolean(filters.search || filters.kind !== "all" || filters.status !== "all" || filters.occurredFrom || filters.occurredThrough);
  return (
    <div className="transaction-list-pane">
      <header className="transaction-list-header">
        <div className="transaction-list-title-row">
          <div>
            <h1>Transactions</h1>
            <p>{history ? `${history.totalCount.toLocaleString()} ${history.totalCount === 1 ? "transaction" : "transactions"}` : "Activity"}</p>
          </div>
          {history && (history.hasPrevious || history.hasMore) && <span className="transaction-page-indicator">Page {history.page}</span>}
        </div>
        <TransactionFilterToolbar createMode={createMode} filters={filters} key={`${selectedId ?? ""}|${createMode ?? ""}|${page}|${filters.search}|${filters.kind}|${filters.status}|${filters.occurredFrom}|${filters.occurredThrough}`} />
      </header>

      {invalidFilters && <p className="transaction-list-alert" role="alert">Search or date range is invalid. Use real calendar dates and keep the start date on or before the end date.</p>}
      {!invalidFilters && history === null && <p className="transaction-list-alert" role="alert">Transaction history is unavailable. Try again after the transaction-history migration is deployed.</p>}

      {history && history.rows.length === 0 ? (
        <div className="transaction-empty-state">
          <span className="transaction-empty-icon"><Icon className="size-[18px]" name="activity" /></span>
          <h2>{hasActiveFilters ? "No matching transactions" : "No transactions yet"}</h2>
          <p>{hasActiveFilters ? "Change or clear the filters to see other activity." : "Record an income, expense, transfer, or account adjustment."}</p>
          {!hasActiveFilters && <div className="transaction-empty-links"><Link data-confirm-discard="true" href={transactionHref(filters, page, { create: "transfer" })} scroll={false}>Transfer</Link><Link data-confirm-discard="true" href={transactionHref(filters, page, { create: "adjustment" })} scroll={false}>Adjust balance</Link></div>}
        </div>
      ) : history && (
        <>
          <div aria-label="Transactions by date" className="transaction-list-scroll" data-master-list-scroll>
            {dateGroups(history.rows).map((group) => (
              <section aria-labelledby={`transaction-date-${group.date}`} className="transaction-date-group" key={group.date}>
                <h2 id={`transaction-date-${group.date}`}>{formatTransactionDate(group.date)}<span>{group.records.length}</span></h2>
                <ul>
                  {group.records.map((record) => {
                    const amount = record.kind === "transfer"
                      ? record.accountMovements.map((movement, index) => `${index === 0 ? "Sent" : "Received"} ${formatSignedAmount(movement.amount, movement.currencyCode)}`)
                      : record.amount !== null && record.currencyCode !== null
                        ? [formatTransactionAmount(record.amount, record.currencyCode, record.kind)]
                        : [];
                    const selected = selectedId === record.id;
                    return (
                      <li key={record.id}>
                        <Link
                          aria-current={selected ? "true" : undefined}
                          className={`transaction-list-row${selected ? " is-selected" : ""}`}
                          data-confirm-discard="true"
                          data-master-item-id={record.id}
                          href={transactionHref(filters, page, { selected: record.id })}
                          scroll={false}
                        >
                          <span aria-hidden="true" className={record.kind === "income" ? "transaction-row-icon is-income" : "transaction-row-icon"}>
                            <Icon className="size-[17px]" name={record.kind === "income" ? "arrow" : "activity"} />
                          </span>
                          <span className="transaction-row-main">
                            <span className="transaction-row-title">{transactionTitle(record)}</span>
                            <span className="transaction-row-subtitle">{record.categoryName}{record.categoryName && " · "}{fundingLabel(record)}</span>
                            <span className="transaction-row-meta">
                              <span>{record.status === "posted" ? "Posted" : record.correctedByTransactionId ? "Voided · corrected" : "Voided"}</span>
                              {reportingFxText(record, today) && <span>{reportingFxText(record, today)}</span>}
                            </span>
                          </span>
                          {amount.length > 0 && <span aria-label="Native transaction amount" className={record.kind === "income" ? "transaction-row-amount is-income" : "transaction-row-amount"}>{amount.map((line) => <span key={line}>{line}</span>)}</span>}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
          </div>
          {(history.hasPrevious || history.hasMore) && (
            <nav aria-label="Transaction history pages" className="transaction-list-pagination">
              {history.hasPrevious ? <Link data-confirm-discard="true" href={transactionHref(filters, page - 1)} scroll={false}>Previous</Link> : <span />}
              {history.hasMore ? <Link data-confirm-discard="true" href={transactionHref(filters, page + 1)} scroll={false}>Next</Link> : <span />}
            </nav>
          )}
        </>
      )}
    </div>
  );
}

function TransactionInspector({
  record,
  filters,
  page,
  timezone,
  today,
  success,
}: {
  record: TransactionRecord | null;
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
      <header className="transaction-inspector-header">
        <div className="transaction-inspector-heading">
          <p>{eventLabel(record)}<span aria-hidden="true"> · </span>{formatTransactionDate(record.occurredOn)}</p>
          <h2 tabIndex={-1} data-inspector-heading>{title}</h2>
        </div>
        <Link aria-label="Close transaction inspector" className="transaction-inspector-close" data-confirm-discard="true" href={closeHref} scroll={false}>
          <svg aria-hidden="true" fill="none" viewBox="0 0 24 24"><path d="m6 6 12 12M18 6 6 18" stroke="currentColor" strokeLinecap="round" strokeWidth="1.8" /></svg>
          <span>Back to list</span>
        </Link>
      </header>

      {successMessage(success) && <p className="transaction-success-note" role="status">{successMessage(success)}</p>}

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
        {canShowFx && reportingFxText(record, today) && <p className="transaction-inspector-fx-summary">{reportingFxText(record, today)}</p>}
      </div>

      <dl className="transaction-inspector-facts">
        <div><dt>Category</dt><dd>{record.kind === "transfer" || record.kind === "balance_adjustment" || record.kind === "card_settlement" ? "Not applicable" : record.categoryName}</dd></div>
          <div><dt>Account / method</dt><dd>{record.kind === "card_settlement" ? `Paid from ${record.fundingAccountName ?? "tracked account"} · one debit in ${record.currencyCode ?? "the account currency"}` : fundingLabel(record)}</dd></div>
          <div><dt>Economic date</dt><dd>{formatTransactionDate(record.occurredOn)}</dd></div>
          <div><dt>Source</dt><dd>{record.source === "telegram" ? "Telegram" : record.source === "import" ? "Import" : "Manual"}</dd></div>
          <div><dt>{timezone ? `Recorded at · ${timezone}` : "Recorded at"}</dt><dd>{timezone ? formatRecordingTime(record.recordedAt, timezone) : "Unavailable"}</dd></div>
      </dl>

      {record.note && <section className="transaction-inspector-section"><h3>Note</h3><p className="whitespace-pre-wrap">{record.note}</p></section>}
      {record.kind === "balance_adjustment" && record.adjustmentReason && <section className="transaction-inspector-section"><h3>Adjustment explanation</h3><p>{record.adjustmentReason}</p><p className="transaction-semantic-note">Excluded from income and spending; the opening balance is unchanged.</p></section>}
      {record.kind === "card_settlement" && <p className="transaction-semantic-note transaction-settlement-note">One debit in the selected account currency; excluded from spending.</p>}
      {record.fundingStatus === "credit_card" && <p className="transaction-semantic-note transaction-settlement-note">Credit-card expense · no account movement</p>}
      {record.fundingStatus === "unassigned" && <p className="transaction-semantic-note transaction-settlement-note">Unassigned · no account movement until reconciled.</p>}

      {canShowFx && record.amount !== null && record.currencyCode !== null && <div className="transaction-inspector-section transaction-inspector-fx"><ReportingFxPanel amount={record.amount} currencyCode={record.currencyCode} history={record.reportingFxHistory} idempotencyKey={randomUUID()} occurredOn={record.occurredOn} returnTo={transactionHref(filters, page)} snapshot={record.reportingFx} today={today} transactionId={record.id} transactionStatus={record.status} /></div>}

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
              return activeAccounts.find((account) => account.id === method.linkedAccountId)?.accountKind !== "investment";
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
          <CardSettlementForm action={recordCardSettlementAction} accounts={activeAccounts.filter((account) => account.accountKind !== "investment")} cancelHref={cancelHref} creditCards={activeMethods.filter((method) => method.methodKind === "credit_card")} defaultDate={dateInTimezone(new Date(), timezone)} idempotencyKey={randomUUID()} returnTo={transactionHref(filters, page)} />
        </>
      ) : (
        <AccountMovementForm action={postBalanceAdjustmentAction} accounts={activeAccounts} cancelHref={cancelHref} defaultDate={dateInTimezone(new Date(), timezone)} idempotencyKey={randomUUID()} mode="adjustment" returnTo={transactionHref(filters, page)} />
      )}
      {kind === "expense" || kind === "income" ? <div className="flex flex-wrap gap-x-4"><Link className="transaction-setup-link" data-confirm-discard="true" href="/categories">Manage categories</Link><Link className="transaction-setup-link" data-confirm-discard="true" href="/settings">Manage payment methods</Link></div> : null}
    </div>
  );
}

export async function TransactionWorkspace({ query, owner }: { query: SearchParams; owner: Owner }) {
  const filters = parseFilters(query);
  const selectedId = scalar(query, "selected") || null;
  const createMode = parseCreateMode(scalar(query, "create"));
  const editing = scalar(query, "edit") === "1" && selectedId !== null;
  const success = parseSuccess(query);
  if (selectedId && !validateTransactionId(selectedId)) notFound();
  if (selectedId && createMode) notFound();

  const requestedPage = Number(scalar(query, "page") || "1");
  const page = Number.isSafeInteger(requestedPage) && requestedPage > 0 && requestedPage <= 20_000 ? requestedPage : 1;
  const invalidFilters = filters.search.length > 120
    || (filters.occurredFrom !== "" && !isValidTransactionDate(filters.occurredFrom))
    || (filters.occurredThrough !== "" && !isValidTransactionDate(filters.occurredThrough))
    || Boolean(filters.occurredFrom && filters.occurredThrough && filters.occurredFrom > filters.occurredThrough);
  const today = tokyoDateToday();
  const needsSetup = createMode !== null || editing;
  const needsTimezone = needsSetup || selectedId !== null;

  if (selectedId && !editing) await resolveTransactionReportingFx(owner.id, selectedId);
  const [historyResult, selectedResult, setupResult, timezone] = await Promise.all([
    invalidFilters ? Promise.resolve(null) : listTransactions(owner.id, filters, page),
    selectedId ? listTransactions(owner.id, EMPTY_FILTERS, 1, selectedId) : Promise.resolve(null),
    needsSetup ? listTransactionSetup(owner.id) : Promise.resolve(null),
    needsTimezone ? getUserTimezone(owner.id) : Promise.resolve(null),
  ]);
  if (selectedId && selectedResult?.ok && selectedResult.value.rows.length === 0) notFound();
  const history = historyResult?.ok ? historyResult.value : null;
  const selectedRecord = selectedResult?.ok ? selectedResult.value.rows[0] ?? null : null;
  const setup = setupResult?.ok ? setupResult.value : null;
  const isCreating = createMode !== null;
  const inspectorOpen = Boolean(selectedId || isCreating);
  const addHref = transactionHref(filters, page, { create: "expense" });
  const list = <TransactionList filters={filters} history={history} selectedId={selectedId} createMode={createMode} page={page} today={today} invalidFilters={invalidFilters} />;
  const inspector = isCreating || editing
    ? <TransactionCreateInspector mode={isCreating ? createMode : null} selectedRecord={selectedRecord} setup={setup} filters={filters} page={page} timezone={timezone ?? "Asia/Tokyo"} />
      : selectedId && selectedResult && !selectedResult.ok
      ? <div className="transaction-inspector-unavailable"><p>Transaction details</p><h2 tabIndex={-1} data-inspector-heading>Transaction unavailable</h2><span>Faylo could not load this transaction.</span><Link aria-label="Back to transactions" className="transaction-inspector-unavailable-link" href={transactionHref(filters, page)} scroll={false}>Back to transactions</Link></div>
      : selectedId
        ? <TransactionInspector record={selectedRecord} filters={filters} page={page} timezone={timezone} today={today} success={success} />
        : <div className="transaction-inspector-empty"><div className="transaction-inspector-empty-mark"><Icon className="size-5" name="activity" /></div><p>Transaction details</p><h2 tabIndex={-1} data-inspector-heading>Select a transaction</h2><span>Choose a row to review its account impact and history.</span></div>;

  return (
    <AppShell activeSection="transactions" accountShortcuts={setupResult ? setupResult.ok ? setupResult.value.accounts : null : undefined} addTransactionHref={addHref} ownerId={owner.id} showAddTransaction={!isCreating && !editing}>
      <style>{`
        .transaction-workspace .transaction-list-header {
          border-color: #343a36;
          padding: 22px 24px 18px;
        }
        .transaction-workspace .transaction-list-title-row {
          gap: 16px;
          margin-bottom: 18px;
        }
        .transaction-workspace .transaction-list-title-row h1 {
          color: #f1f3f2;
          font-size: 23px;
          letter-spacing: -0.04em;
        }
        .transaction-workspace .transaction-list-title-row p,
        .transaction-workspace .transaction-page-indicator {
          color: #aab3ad;
          font-size: 12px;
        }
        .transaction-workspace .transaction-date-group h2 {
          min-height: 38px;
          border-color: #303632;
          background: #191c1a;
          color: #c1c9c3;
          font-size: 12px;
        }
        .transaction-workspace .transaction-list-row {
          min-height: 78px;
          grid-template-columns: 36px minmax(0, 1fr) minmax(0, 34%);
          align-items: start;
          gap: 12px;
          padding-top: 12px;
          padding-bottom: 12px;
        }
        .transaction-workspace .transaction-row-main {
          align-self: center;
          gap: 4px;
        }
        .transaction-workspace .transaction-row-title,
        .transaction-workspace .transaction-row-subtitle {
          overflow: visible;
          text-overflow: clip;
          white-space: normal;
          overflow-wrap: anywhere;
        }
        .transaction-workspace .transaction-row-title {
          font-size: 14px;
          line-height: 1.35;
        }
        .transaction-workspace .transaction-row-subtitle {
          color: #aab3ad;
          font-size: 12px;
          line-height: 1.4;
        }
        .transaction-workspace .transaction-row-meta {
          color: #a3ada6;
          font-size: 11px;
          gap: 4px 8px;
        }
        .transaction-workspace .transaction-row-amount {
          width: 100%;
          max-width: none;
          align-self: center;
          justify-items: end;
          color: #f0f3f1;
          font-size: 13px;
          line-height: 1.4;
          overflow-wrap: anywhere;
        }
        .transaction-workspace .transaction-row-amount > span {
          max-width: 100%;
          overflow-wrap: anywhere;
        }
        .transaction-workspace .transaction-inspector-header,
        .transaction-workspace .transaction-create-header {
          gap: 18px;
          padding-bottom: 20px;
          border-color: #3a403c;
        }
        .transaction-workspace .transaction-inspector-heading > p,
        .transaction-workspace .transaction-create-header > div > p {
          color: #b1bbb4;
          font-size: 12px;
        }
        .transaction-workspace .transaction-inspector-heading h2,
        .transaction-workspace .transaction-create-header h2 {
          font-size: clamp(23px, 2vw, 30px);
          line-height: 1.2;
          overflow-wrap: anywhere;
        }
        .transaction-workspace .transaction-inspector-primary {
          margin-top: 22px;
          border-color: #3a423c;
          background: #171a18;
          padding: 20px;
        }
        .transaction-workspace .transaction-inspector-amount-row > p,
        .transaction-workspace .transaction-inspector-fx-summary {
          color: #b0bab3;
          font-size: 13px;
          line-height: 1.5;
        }
        .transaction-workspace .transaction-status {
          min-height: 28px;
          padding: 0 10px;
          font-size: 12px;
        }
        .transaction-workspace .transaction-inspector-amount {
          max-width: 100%;
          font-size: clamp(27px, 3.4vw, 38px);
          line-height: 1.2;
          overflow-wrap: anywhere;
        }
        .transaction-workspace .transaction-transfer-amounts h3,
        .transaction-workspace .transaction-inspector-section h3 {
          color: #b5beb8;
          font-size: 12px;
          letter-spacing: 0;
          text-transform: none;
        }
        .transaction-workspace .transaction-transfer-amounts p,
        .transaction-workspace .transaction-transfer-amounts strong,
        .transaction-workspace .transaction-inspector-facts > div,
        .transaction-workspace .transaction-inspector-section p {
          font-size: 14px;
          line-height: 1.5;
        }
        .transaction-workspace .transaction-transfer-amounts strong,
        .transaction-workspace .transaction-inspector-facts dd {
          overflow-wrap: anywhere;
        }
        .transaction-workspace .transaction-inspector-facts {
          margin-top: 20px;
        }
        .transaction-workspace .transaction-inspector-facts > div {
          grid-template-columns: minmax(100px, 0.7fr) minmax(0, 1.3fr);
          gap: 14px;
          padding: 12px 0;
        }
        .transaction-workspace .transaction-inspector-facts dt,
        .transaction-workspace .transaction-semantic-note,
        .transaction-workspace .transaction-audit-meta {
          color: #aab3ad;
        }
        .transaction-workspace .transaction-inspector-section {
          padding: 18px 0;
        }
        .transaction-workspace .transaction-audit-section a,
        .transaction-workspace .transaction-action-secondary {
          min-height: 44px;
          font-size: 14px;
        }
        .transaction-workspace .transaction-void-details summary {
          min-height: 44px;
        }
        .transaction-workspace .transaction-inspector-close span {
          display: none;
        }
        .transaction-workspace :is(a, button, summary, input, select):focus-visible {
          outline: 2px solid #9fdbb5;
          outline-offset: 3px;
        }
        @media (max-width: 1023px) {
          .transaction-workspace .transaction-list-header {
            padding: 18px 20px 16px;
          }
          .transaction-workspace .transaction-list-row {
            grid-template-columns: 34px minmax(0, 1fr) minmax(0, 32%);
            padding-right: 18px;
            padding-left: 18px;
          }
          .transaction-workspace .transaction-list-row.is-selected {
            padding-left: 16px;
          }
          .transaction-workspace .transaction-inspector-scroll {
            padding: 20px 20px calc(24px + env(safe-area-inset-bottom));
          }
          .transaction-workspace .transaction-inspector-empty {
            display: flex;
          }
        }
        @media (max-width: 639px) {
          .transaction-workspace .transaction-list-title-row h1 {
            font-size: 21px;
          }
          .transaction-workspace .transaction-list-header {
            padding-right: 16px;
            padding-left: 16px;
          }
          .transaction-workspace .transaction-list-row {
            grid-template-columns: 30px minmax(0, 1fr) minmax(0, 36%);
            gap: 9px;
            padding-right: 13px;
            padding-left: 13px;
          }
          .transaction-workspace .transaction-list-row.is-selected {
            padding-left: 11px;
          }
          .transaction-workspace .transaction-row-title {
            font-size: 13px;
          }
          .transaction-workspace .transaction-row-subtitle {
            font-size: 11px;
          }
          .transaction-workspace .transaction-row-meta {
            font-size: 10px;
          }
          .transaction-workspace .transaction-row-amount {
            font-size: 11px;
          }
          .transaction-workspace .transaction-inspector-scroll {
            padding-right: 16px;
            padding-left: 16px;
          }
          .transaction-workspace .transaction-inspector-close {
            width: auto;
            min-width: 44px;
            padding: 0 10px;
            grid-auto-flow: column;
            gap: 8px;
            font-size: 12px;
            text-decoration: none;
          }
          .transaction-workspace .transaction-inspector-close span {
            display: inline;
            white-space: nowrap;
          }
          .transaction-workspace .transaction-inspector-primary {
            padding: 16px;
          }
          .transaction-workspace .transaction-inspector-amount-row {
            align-items: flex-start;
            flex-wrap: wrap;
          }
          .transaction-workspace .transaction-inspector-facts > div {
            grid-template-columns: minmax(80px, 0.7fr) minmax(0, 1.3fr);
            gap: 10px;
            font-size: 13px;
          }
          .transaction-workspace .transaction-inspector-amount {
            font-size: clamp(25px, 7vw, 32px);
          }
        }
      `}</style>
      <div className="transaction-workspace">
        <MasterDetailFrame inspector={inspector} inspectorLabel="Transaction inspector" inspectorOpen={inspectorOpen} list={list} listLabel="Transaction list" />
      </div>
    </AppShell>
  );
}


