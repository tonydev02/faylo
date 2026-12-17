import Link from "next/link";
import { AppShell, Icon } from "@/components/app-shell";
import { AccountForm } from "@/components/accounts/account-form";
import { AccountSettingsForm, ArchiveAccountForm, DeleteAccountForm } from "@/components/accounts/account-settings-form";
import { MasterDetailFrame } from "@/components/master-detail-frame";
import type { AccountMovement, AccountMovementResult } from "@/lib/accounts/movement-history";
import type { TrackedAccount } from "@/lib/accounts/repository";
import { formatBalanceAsOf, formatEffectiveBalance, formatOpeningDate } from "@/lib/accounts/presentation";
import { formatMoney, supportedCurrencies } from "@/lib/accounts/money";
import { formatSignedAmount, formatTransactionDate } from "@/lib/transactions/presentation";

type Notice = "created" | "saved" | "archived" | "deleted" | null;
type Props = {
  email: string | null;
  ownerId: string;
  accounts: TrackedAccount[] | null;
  selectedId: string | null;
  creating: boolean;
  editing: boolean;
  movements: AccountMovementResult | null;
  defaultDate: string;
  notice: Notice;
};

const KIND_LABELS = { bank: "Bank", cash: "Cash", investment: "Investment ledger" } as const;
const NOTICE_TEXT = {
  created: "Account created. The opening balance is a starting snapshot, not income or an expense.",
  saved: "Account changes saved.",
  archived: "Account archived. Its balance remains visible and read-only.",
  deleted: "Unused account deleted.",
} as const;

function accountsHref(selectedId?: string | null, state?: "create" | "edit"): string {
  const query = new URLSearchParams();
  if (selectedId) query.set("selected", selectedId);
  if (state === "create") query.set("create", "account");
  if (state === "edit") query.set("edit", "1");
  return `/accounts${query.size ? `?${query.toString()}` : ""}`;
}

function formatBalanceAsOfDate(value: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "short",
    day: "numeric",
  }).format(new Date(value));
}

function AccountRow({ account, selected }: { account: TrackedAccount; selected: boolean }) {
  return (
    <li>
      <Link
        aria-current={selected ? "true" : undefined}
        className={`account-workspace-row${selected ? " is-selected" : ""}${account.status === "archived" ? " is-archived" : ""}`}
        data-confirm-discard="true"
        data-master-item-id={account.id}
        href={accountsHref(account.id)}
        scroll={false}
      >
        <span className="account-workspace-row-main">
          <span className="account-workspace-row-name" style={{ display: "block", fontSize: 15, lineHeight: 1.35, overflowWrap: "anywhere" }}>{account.name}</span>
          <span className="account-workspace-row-meta">{KIND_LABELS[account.accountKind]} · {account.currencyCode}{account.status === "archived" ? " · Archived" : ""}</span>
        </span>
        <span className="account-workspace-row-balance" style={{ whiteSpace: "normal", overflowWrap: "anywhere", fontVariantNumeric: "tabular-nums", lineHeight: 1.3 }}>
          <span style={{ display: "block", color: "inherit", fontSize: 16, fontWeight: 650, lineHeight: 1.3, overflowWrap: "anywhere" }}>{formatEffectiveBalance(account.balance, account.currencyCode)}</span>
          <span
            style={{ overflow: "visible", textOverflow: "clip", whiteSpace: "normal", overflowWrap: "anywhere", lineHeight: 1.45 }}
            title={account.balance === null ? undefined : `As of ${formatBalanceAsOf(account.asOf)}`}
          >
            {account.balance === null ? `From ${formatOpeningDate(account.openingAsOf)}` : `As of ${formatBalanceAsOfDate(account.asOf)}`}
          </span>
        </span>
      </Link>
    </li>
  );
}

function AccountGroup({ title, accounts, selectedId }: { title: string; accounts: TrackedAccount[]; selectedId: string | null }) {
  return (
    <section className="account-workspace-group" aria-label={title}>
      <h2>{title}<span>{accounts.length}</span></h2>
      {accounts.length === 0 ? <p className="account-workspace-group-empty">No {title.toLowerCase()} yet.</p> : (
        <ul>{accounts.map((account) => <AccountRow account={account} key={account.id} selected={account.id === selectedId} />)}</ul>
      )}
    </section>
  );
}

function AccountsList({ accounts, selectedId, creating, notice }: Pick<Props, "accounts" | "selectedId" | "creating" | "notice">) {
  const active = accounts?.filter((account) => account.status === "active") ?? [];
  const archived = accounts?.filter((account) => account.status === "archived") ?? [];
  const bankCash = active.filter((account) => account.accountKind !== "investment");
  const investments = active.filter((account) => account.accountKind === "investment");
  const archivedBankCash = archived.filter((account) => account.accountKind !== "investment");
  const archivedInvestments = archived.filter((account) => account.accountKind === "investment");
  const inspectorOpen = Boolean(selectedId || creating);

  return (
    <div className="account-workspace-list">
      <header className="account-workspace-list-header">
        <div>
          <p>Native-currency balances</p>
          <h1>Accounts</h1>
          <span>{accounts ? `${accounts.length} ${accounts.length === 1 ? "account" : "accounts"}` : "Account library"}</span>
        </div>
        <Link aria-label="Add account" className="account-workspace-add" data-confirm-discard="true" href={accountsHref(null, "create")} scroll={false}><Icon className="size-4" name="plus" /><span>Add account</span></Link>
      </header>
      {notice && !inspectorOpen && <p className="account-workspace-notice" role="status">{NOTICE_TEXT[notice]}</p>}
      <div className="account-workspace-scroll" data-master-list-scroll tabIndex={0}>
        {accounts === null ? (
          <div className="account-workspace-state" role="alert">
            <span aria-hidden="true" className="account-workspace-state-mark">!</span>
            <h2>Accounts unavailable</h2>
            <p>Faylo could not load account balances. No account data was changed.</p>
            <Link data-confirm-discard="true" href="/accounts" scroll={false}>Try again</Link>
          </div>
        ) : accounts.length === 0 ? (
          <div className="account-workspace-state">
            <span aria-hidden="true" className="account-workspace-state-mark"><Icon className="size-5" name="accounts" /></span>
            <h2>No accounts yet</h2>
            <p>Add a bank, cash, or investment ledger account with its current native-currency opening balance.</p>
            <Link data-confirm-discard="true" href={accountsHref(null, "create")} scroll={false}>Create your first account</Link>
            <small>Opening balances are starting snapshots, not income or expenses. No historical activity is created.</small>
          </div>
        ) : (
          <>
            <AccountGroup accounts={bankCash} selectedId={selectedId} title="Bank & cash" />
            <AccountGroup accounts={investments} selectedId={selectedId} title="Investment ledgers" />
            {archived.length > 0 && <>
              <AccountGroup accounts={archivedBankCash} selectedId={selectedId} title="Archived bank & cash" />
              <AccountGroup accounts={archivedInvestments} selectedId={selectedId} title="Archived investment ledgers" />
            </>}
            <p className="account-workspace-footnote">Balances remain separate by currency. Investment ledger balances are not market valuations.</p>
          </>
        )}
      </div>
    </div>
  );
}

function MovementList({ movementResult, accounts, asOf }: { movementResult: AccountMovementResult | null; accounts: TrackedAccount[]; asOf: string }) {
  if (movementResult === null) return <div className="account-movements-empty"><h3>No recorded movements</h3><p>Transfers, settlements, income, expenses, and adjustments appear here after they affect this account.</p></div>;
  if (!movementResult.ok) return <p className="account-movements-alert" role="alert">Account movements are unavailable. The balance above remains the stored account balance.</p>;
  if (movementResult.value.length === 0) return <div className="account-movements-empty"><h3>No recorded movements</h3><p>The opening snapshot is the current balance baseline. No historical activity has been reconstructed.</p></div>;

  const accountNames = new Map(accounts.map((account) => [account.id, account.name]));
  return (
    <ol className="account-movement-list">
      {movementResult.value.map((movement) => <AccountMovementRow accounts={accountNames} asOf={asOf} movement={movement} key={`${movement.transactionId}:${movement.recordedAt}`} />)}
    </ol>
  );
}

function AccountMovementRow({ movement, accounts, asOf }: { movement: AccountMovement; accounts: Map<string, string>; asOf: string }) {
  const isFuture = Date.parse(movement.occurredAt) > Date.parse(asOf);
  const transferDetail = movement.counterpart
    ? `${movement.amount.startsWith("-") ? "To" : "From"} ${accounts.get(movement.counterpart.accountId) ?? "another account"} · ${formatSignedAmount(movement.counterpart.amount, movement.counterpart.currencyCode)}`
    : movement.kind === "balance_adjustment" ? "Audited balance adjustment"
      : movement.kind === "card_settlement" ? "Card settlement · excluded from spending"
        : movement.kind === "transfer" ? "Own-account transfer"
          : movement.kind === "expense" ? "Expense" : "Income";
  const movementStatus = [
    movement.status === "voided" ? "Voided" : null,
    isFuture ? "Future-dated" : null,
    movement.status === "voided" || isFuture ? "Excluded from current balance" : null,
  ].filter(Boolean).join(" · ");
  return (
    <li className={movement.status === "voided" ? "is-voided" : ""}>
      <div className="account-movement-main">
        <strong>{movement.description}</strong>
        <span>{[transferDetail, movementStatus].filter(Boolean).join(" · ")}</span>
      </div>
      <div className="account-movement-value">
        <strong>{formatSignedAmount(movement.amount, movement.currencyCode)}</strong>
        <span>{formatTransactionDate(movement.occurredOn)}</span>
      </div>
    </li>
  );
}

function AccountInspector({ props, account }: { props: Props; account: TrackedAccount | null }) {
  const closeHref = accountsHref();
  const selectedHref = accountsHref(account?.id);
  const notice = props.notice ? <p className="account-workspace-notice" role="status">{NOTICE_TEXT[props.notice]}</p> : null;

  if (props.creating) return (
    <div className="account-inspector-scroll">
      <header className="account-inspector-header"><div><p>Account setup</p><h2 data-inspector-heading tabIndex={-1}>Add an account</h2></div><Link aria-label="Close account inspector" className="account-inspector-close" data-confirm-discard="true" href={closeHref} scroll={false}><span aria-hidden="true">×</span></Link></header>
      <p className="account-inspector-intro">Enter a verified current balance. Tracking begins on the opening date; no past transactions are recreated.</p>
      <AccountForm currencies={supportedCurrencies()} defaultDate={props.defaultDate} />
    </div>
  );

  if (!account) return (
    <div className="account-inspector-empty">
      <span aria-hidden="true" className="account-workspace-state-mark"><Icon className="size-5" name="accounts" /></span>
      <p>Account inspector</p>
      <h2 data-inspector-heading tabIndex={-1}>{props.accounts === null ? "Accounts unavailable" : props.selectedId ? "Account unavailable" : "Select an account"}</h2>
      <span>{props.accounts === null ? "Account balances could not be loaded. Try again after the account service is available." : props.selectedId ? "This account may have been deleted or is no longer available to this owner." : "Choose a bank, cash, or investment ledger account to review its current balance and real movements."}</span>
      {props.selectedId && <Link className="account-inspector-back" href={closeHref} scroll={false}>Back to accounts</Link>}
      {props.accounts === null && <Link className="account-inspector-back" href="/accounts" scroll={false}>Try again</Link>}
    </div>
  );

  if (props.editing) return (
    <div className="account-inspector-scroll">
      <header className="account-inspector-header"><div><p>{KIND_LABELS[account.accountKind]} · settings</p><h2 data-inspector-heading tabIndex={-1}>Edit account</h2></div><Link aria-label="Close account editor" className="account-inspector-close" data-confirm-discard="true" href={selectedHref} scroll={false}><span aria-hidden="true">×</span></Link></header>
      {notice}
      {account.status === "active" ? <AccountSettingsForm accountId={account.id} includeInAssets={account.includeInAssets} key={account.id} name={account.name} /> : <p className="account-movements-alert" role="note">Archived accounts are read-only. Their name and tracked-assets preference cannot be changed here.</p>}
      {account.status === "active" && <section className="account-inspector-danger"><h3>Archive account</h3><p>Keep the account and its history, but make it read-only and unavailable for new activity.</p><ArchiveAccountForm accountId={account.id} accountName={account.name} /></section>}
      <section className="account-inspector-danger"><h3>Delete unused account</h3><p>Deletion is available only when no transactions, payment methods, or other records depend on this account.</p><DeleteAccountForm accountId={account.id} accountName={account.name} /></section>
    </div>
  );

  return (
    <div className="account-inspector-scroll">
      <header className="account-inspector-header"><div><p>{KIND_LABELS[account.accountKind]} · {account.currencyCode}{account.status === "archived" ? " · archived" : ""}</p><h2 data-inspector-heading tabIndex={-1}>{account.name}</h2></div><Link aria-label="Close account inspector" className="account-inspector-close" data-confirm-discard="true" href={closeHref} scroll={false}><span aria-hidden="true">×</span></Link></header>
      {notice}
      <section aria-label="Current account balance" className="account-inspector-balance">
        <p>Current native-currency balance</p>
        <strong style={{ maxWidth: "100%", overflowWrap: "anywhere", fontVariantNumeric: "tabular-nums" }}>{formatEffectiveBalance(account.balance, account.currencyCode)}</strong>
        <span style={{ overflowWrap: "anywhere", fontVariantNumeric: "tabular-nums" }}>{account.balance === null ? `Tracking begins ${formatOpeningDate(account.openingAsOf)}` : `As of ${formatBalanceAsOf(account.asOf)}`}</span>
        <small>{account.includeInAssets ? "Included in tracked assets · native currency only" : "Excluded from tracked assets"}</small>
        {account.accountKind === "investment" && <small className="account-investment-note" style={{ fontSize: 13, lineHeight: 1.55 }}>Ledger balance from its opening snapshot and posted account entries. No market valuation is stored.</small>}
      </section>
      <section aria-labelledby="account-movements-title" className="account-inspector-movements">
        <div className="account-inspector-section-heading"><div><p>Latest recorded activity · up to 50 rows</p><h3 id="account-movements-title">Actual movements</h3></div><Link href="/transactions" scroll={false}>All transactions</Link></div>
        <p className="account-movements-history-note" style={{ fontSize: 12, lineHeight: 1.5, overflowWrap: "anywhere" }}>Recorded history may include voided or future-dated entries excluded from the current balance. A later investment valuation can supersede earlier ledger entries.</p>
        <MovementList accounts={props.accounts ?? []} asOf={account.asOf} movementResult={props.movements} />
      </section>
      <section aria-label="Account actions" className="account-inspector-actions">
        <h3>Record a movement</h3>
        {account.status === "active" ? <div>
          <Link href="/transactions?create=transfer" scroll={false}>Transfer</Link>
          <Link href="/transactions?create=adjustment" scroll={false}>Adjust balance</Link>
        </div> : <p>This account is archived and cannot receive new activity.</p>}
      </section>
      <details className="account-inspector-settings">
        <summary><span>Account settings</span><span>Rename, archive, or delete</span></summary>
        <Link className="account-settings-edit-link" data-confirm-discard="true" href={accountsHref(account.id, "edit")} scroll={false}>Edit account details</Link>
        <dl>
          <div><dt>Opening balance</dt><dd>{formatMoney(account.openingBalance, account.currencyCode)}</dd></div>
          <div><dt>Opening date</dt><dd>{formatOpeningDate(account.openingAsOf)}</dd></div>
          <div><dt>Account type</dt><dd>{KIND_LABELS[account.accountKind]}</dd></div>
        </dl>
        {account.accountKind === "investment" && <p className="account-investment-note">This is a ledger balance from the opening snapshot and posted movements, not a market valuation. Valuation tracking is not available here.</p>}
      </details>
    </div>
  );
}

export function AccountsWorkspace(props: Props) {
  const account = props.accounts?.find((candidate) => candidate.id === props.selectedId) ?? null;
  const inspectorOpen = Boolean(props.selectedId || props.creating);
  const list = <AccountsList accounts={props.accounts} creating={props.creating} notice={props.notice} selectedId={props.selectedId} />;
  const inspector = <AccountInspector account={account} props={props} />;
  return (
    <AppShell activeSection="accounts" accountShortcuts={props.accounts} ownerId={props.ownerId} showAddTransaction>
      <MasterDetailFrame inspector={inspector} inspectorLabel="Account inspector" inspectorOpen={inspectorOpen} list={list} listLabel="Accounts" />
    </AppShell>
  );
}
