import Link from "next/link";
import { AppShell, Icon } from "@/components/app-shell";
import { AccountForm } from "@/components/accounts/account-form";
import { AccountSettingsForm, ArchiveAccountForm, DeleteAccountForm } from "@/components/accounts/account-settings-form";
import { InvestedSoFarForm, InvestmentValueForm, ValuationHistoryRow } from "@/components/accounts/investment-value-forms";
import { GoldAddEntry, GoldEntryForm, GoldEntryRow } from "@/components/accounts/gold-entry-forms";
import type { GoldEntryRecord } from "@/lib/gold/repository";
import { gramsHeldOn, latestPriceUpdate, milligramsToGrams } from "@/lib/gold/ledger";
import { GOLD_ADD_PRICE_LABEL, goldAddPriceHref, goldGramsLabel, goldInspectorSections, goldRowDisplay, type GoldAccountSummary } from "@/lib/gold/summary";
import { MasterDetailFrame } from "@/components/master-detail-frame";
import type { AccountMovement, AccountMovementResult } from "@/lib/accounts/movement-history";
import type { TrackedAccount } from "@/lib/accounts/repository";
import { formatBalanceAsOf, formatEffectiveBalance, formatOpeningDate } from "@/lib/accounts/presentation";
import { formatMoney, supportedCurrencies } from "@/lib/accounts/money";
import { InspectorGainValue } from "@/components/investments/gain-text";
import type { AccountGain } from "@/lib/investments/gain";
import type { InvestmentAccountState, InvestmentValuation } from "@/lib/investments/repository";
import { valuationRowKey } from "@/lib/investments/valuation-state.ts";
import { formatSignedAmount, formatTransactionDate } from "@/lib/transactions/presentation";

type Notice = "created" | "saved" | "archived" | "deleted" | "value-saved" | "value-deleted" | "invested-saved" | "gold-saved" | "gold-deleted" | null;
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
  // Investment values (#107). null when the value read failed; the valuation history is loaded for the selected account only.
  investments: InvestmentAccountState[] | null;
  valuations: InvestmentValuation[] | null;
  // Investment or gold gain (#109, #111) for the selected account: its cost and gain, or "unavailable" when the cost could not
  // be read.
  investmentGain: AccountGain | "unavailable" | null;
  // True when the owner is setting invested so far from the inspector (?invested=1).
  investing: boolean;
  // Gold entries (#110) of the selected gold account, newest first; null when they could not be read.
  goldEntries: GoldEntryRecord[] | null;
  // The gold entry whose edit form the add-price link opens (#111); null when the link is not in use.
  openGoldEntryId: string | null;
  // Gold summaries (#110 review item 4): grams held and entry count of every gold account; null when the read failed.
  goldSummaries: GoldAccountSummary[] | null;
};

const KIND_LABELS = { bank: "Bank", cash: "Cash", investment: "Investment ledger", gold: "Gold" } as const;
const NOTICE_TEXT = {
  created: "Account created. The opening balance is a starting snapshot, not income or an expense.",
  saved: "Account changes saved.",
  archived: "Account archived. Its balance remains visible and read-only.",
  deleted: "Unused account deleted.",
  "value-saved": "Value saved. The balance uses the latest value and later transfers.",
  "value-deleted": "Value deleted. The balance now uses the remaining values.",
  "invested-saved": "Invested so far saved. Gain now uses this cost.",
  "gold-saved": "Gold entry saved. Grams held and the value use the entries and the latest price.",
  "gold-deleted": "Gold entry deleted. Grams held and the value are recalculated from the remaining entries.",
} as const;

function accountsHref(selectedId?: string | null, state?: "create" | "edit" | "invested"): string {
  const query = new URLSearchParams();
  if (selectedId) query.set("selected", selectedId);
  if (state === "create") query.set("create", "account");
  if (state === "edit") query.set("edit", "1");
  if (state === "invested") query.set("invested", "1");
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

function StaleChip({ label = "Stale" }: { label?: string }) {
  return <span className="investment-stale-chip">{label}</span>;
}

// The price date on a gold row reads "Nov 12", as in the mockup.
const GOLD_PRICE_DATE = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

// A gold row's balance (#110 review item 4, mockup Net-Worth.html): the value and its price date, or "No entries yet", or
// "No price yet" when entries exist without a price. A failed or missing read shows "— / Value unavailable" (#110 review M1).
function GoldRowBalance({ account, state, investmentsUnavailable, summary }: {
  account: TrackedAccount;
  state: InvestmentAccountState | undefined;
  investmentsUnavailable: boolean;
  summary: GoldAccountSummary | undefined;
}) {
  const valued = Boolean(state && state.hasValue && state.balance !== null && state.valuedOn !== null);
  const display = goldRowDisplay({ investmentsUnavailable, hasState: state !== undefined, valued, summary });
  if (display === "valued" && state && state.balance !== null && state.valuedOn !== null) {
    return (
      <>
        <strong>{formatMoney(state.balance, account.currencyCode)}</strong>
        <span>Price {GOLD_PRICE_DATE.format(new Date(`${state.valuedOn}T00:00:00Z`))}{state.stale && <> <StaleChip label="Stale value" /></>}</span>
      </>
    );
  }
  if (display === "unavailable") return <><span>—</span><span>Value unavailable</span></>;
  return <span>{display === "no-entries" ? "No entries yet" : "No price yet"}</span>;
}

// Investment rows show the current value (or "No value yet") instead of the ledger balance (#107).
function InvestmentRowBalance({ account, state, unavailable }: { account: TrackedAccount; state: InvestmentAccountState | undefined; unavailable: boolean }) {
  if (unavailable || !state) return <><span>—</span><span>Value unavailable</span></>;
  // Without a value the ledger balance stays visible as a labelled ledger figure. It is never shown as the value.
  // Gold has no ledger balance of its own to show: transfers into it never change its value (#110).
  const ledger = account.balance === null || account.accountKind === "gold" ? null : <span className="investment-ledger-note">Ledger balance {formatMoney(account.balance, account.currencyCode)}</span>;
  if (!state.hasValue || state.balance === null || state.valuedOn === null) return <><span>—</span><span>No value yet</span>{ledger}</>;
  return (
    <>
      <strong>{formatMoney(state.balance, account.currencyCode)}</strong>
      <span>Value {formatOpeningDate(state.valuedOn)}{state.stale && <> <StaleChip /></>}</span>
    </>
  );
}

function AccountRow({ account, selected, investment, investmentsUnavailable, goldSummaries }: {
  account: TrackedAccount;
  selected: boolean;
  investment?: InvestmentAccountState;
  investmentsUnavailable: boolean;
  goldSummaries: GoldAccountSummary[] | null;
}) {
  // Gold accounts are valued like investments: their row shows the value from the same read (#110).
  const isInvestment = account.accountKind === "investment";
  const isGold = account.accountKind === "gold";
  const summary = goldSummaries?.find((candidate) => candidate.accountId === account.id);
  const archivedSuffix = account.status === "archived" ? " · Archived" : "";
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
          <span className="account-workspace-row-name">{account.name}</span>
          {isGold
            ? <span className="account-workspace-row-meta">{summary ? `Gold · ${goldGramsLabel(summary.gramsHeld)}${archivedSuffix}` : `Gold${archivedSuffix}`}</span>
            : <span className="account-workspace-row-meta">{KIND_LABELS[account.accountKind]} · {account.currencyCode}{archivedSuffix}</span>}
        </span>
        <span className="account-workspace-row-balance">
          {isGold
            ? <GoldRowBalance account={account} investmentsUnavailable={investmentsUnavailable} state={investment} summary={summary} />
            : isInvestment ? <InvestmentRowBalance account={account} state={investment} unavailable={investmentsUnavailable} /> : <>
            {formatEffectiveBalance(account.balance, account.currencyCode)}
            <span title={account.balance === null ? undefined : `As of ${formatBalanceAsOf(account.asOf)}`}>
              {account.balance === null ? `From ${formatOpeningDate(account.openingAsOf)}` : `As of ${formatBalanceAsOfDate(account.asOf)}`}
            </span>
          </>}
        </span>
      </Link>
    </li>
  );
}

function AccountGroup({ title, accounts, selectedId, investments, investmentsUnavailable, goldSummaries }: {
  title: string;
  accounts: TrackedAccount[];
  selectedId: string | null;
  investments: Map<string, InvestmentAccountState>;
  investmentsUnavailable: boolean;
  goldSummaries: GoldAccountSummary[] | null;
}) {
  return (
    <section className="account-workspace-group" aria-label={title}>
      <h2>{title}<span>{accounts.length}</span></h2>
      {accounts.length === 0 ? <p className="account-workspace-group-empty">No {title.toLowerCase()} yet.</p> : (
        <ul>{accounts.map((account) => (
          <AccountRow
            account={account}
            investment={investments.get(account.id)}
            goldSummaries={goldSummaries}
            investmentsUnavailable={investmentsUnavailable}
            key={account.id}
            selected={account.id === selectedId}
          />
        ))}</ul>
      )}
    </section>
  );
}

function AccountsList({ accounts, selectedId, creating, notice, investmentStates, goldSummaries }: Pick<Props, "accounts" | "selectedId" | "creating" | "notice"> & { investmentStates: InvestmentAccountState[] | null; goldSummaries: GoldAccountSummary[] | null }) {
  const investmentMap = new Map((investmentStates ?? []).map((state) => [state.accountId, state]));
  const investmentsUnavailable = investmentStates === null;
  const active = accounts?.filter((account) => account.status === "active") ?? [];
  const archived = accounts?.filter((account) => account.status === "archived") ?? [];
  const isValued = (account: TrackedAccount) => account.accountKind === "investment" || account.accountKind === "gold";
  const bankCash = active.filter((account) => !isValued(account));
  const investments = active.filter(isValued);
  const archivedBankCash = archived.filter((account) => !isValued(account));
  const archivedInvestments = archived.filter(isValued);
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
            <AccountGroup accounts={bankCash} investments={investmentMap} goldSummaries={goldSummaries} investmentsUnavailable={investmentsUnavailable} selectedId={selectedId} title="Bank & cash" />
            <AccountGroup accounts={investments} investments={investmentMap} goldSummaries={goldSummaries} investmentsUnavailable={investmentsUnavailable} selectedId={selectedId} title="Investment ledgers" />
            {archived.length > 0 && <>
              <AccountGroup accounts={archivedBankCash} investments={investmentMap} goldSummaries={goldSummaries} investmentsUnavailable={investmentsUnavailable} selectedId={selectedId} title="Archived bank & cash" />
              <AccountGroup accounts={archivedInvestments} investments={investmentMap} goldSummaries={goldSummaries} investmentsUnavailable={investmentsUnavailable} selectedId={selectedId} title="Archived investment ledgers" />
            </>}
            <p className="account-workspace-footnote">Balances remain separate by currency. Investment values are typed in by hand, not live prices.</p>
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

const MOVEMENT_LABELS: Record<AccountMovement["kind"], string> = {
  income: "Income",
  expense: "Expense",
  transfer: "Transfer",
  card_settlement: "Card settlement",
  balance_adjustment: "Balance adjustment",
};

// Value history, newest first: typed values (editable while the account is active) and posted movements (read-only).
function InvestmentHistory({ account, valuations, movements, archived }: {
  account: TrackedAccount;
  valuations: InvestmentValuation[];
  movements: AccountMovementResult | null;
  archived: boolean;
}) {
  const movementRows = movements?.ok ? movements.value.filter((movement) => movement.status === "posted") : [];
  const items = [
    // Same-day order: the value sits above the transfer. The key changes on every save, so an edited row remounts closed.
    ...valuations.map((valuation) => ({ date: valuation.valuedOn, order: 0, key: valuationRowKey(valuation), valuation })),
    ...movementRows.map((movement) => ({ date: movement.occurredOn, order: 1, key: `movement:${movement.transactionId}:${movement.recordedAt}`, movement })),
  ].sort((left, right) => (right.date === left.date ? left.order - right.order : right.date.localeCompare(left.date)));

  return (
    <>
      {movements && !movements.ok && <p className="account-movements-alert" role="alert">Transfers could not be loaded. The values above are unchanged.</p>}
      <ol className="account-movement-list">
        {items.map((item) => "valuation" in item ? (
          <ValuationHistoryRow
            accountId={account.id}
            archived={archived}
            currencyCode={account.currencyCode}
            key={item.key}
            valuationId={item.valuation.id}
            valueAmount={item.valuation.valueAmount}
            valuedOn={item.valuation.valuedOn}
          />
        ) : (
          <li className="is-transfer" key={item.key}>
            <div className="account-movement-main">
              <strong>{formatTransactionDate(item.movement.occurredOn)}</strong>
              <span>{item.movement.kind === "transfer" ? (item.movement.amount.startsWith("-") ? "Transfer out" : "Transfer in") : MOVEMENT_LABELS[item.movement.kind]}</span>
            </div>
            <div className="account-movement-value">
              <strong>{formatSignedAmount(item.movement.amount, item.movement.currencyCode)}</strong>
            </div>
          </li>
        ))}
      </ol>
    </>
  );
}

// The Gain row of the inspector's facts (#109, #111): the gain, or the reason there is none. A cost that is not known links
// to add it (invested so far for an investment, the entry without a total paid for gold), unless the account is archived
// (archived accounts are read-only), where the row reads "Not yet known".
function InspectorGainRow({ archived, gain, addHref, addLabel }: { archived: boolean; gain: AccountGain; addHref: string | null; addLabel: string }) {
  if (gain.gain !== null) {
    return <div><dt className="gain-label">Gain</dt><dd><InspectorGainValue gain={gain.gain} /></dd></div>;
  }
  if (gain.nonPositiveCost) {
    return <div><dt className="gain-label">Gain</dt><dd className="investment-fact-muted">Gain not shown when cost is zero or less</dd></div>;
  }
  if (gain.needsInvestedSoFar) {
    return (
      <div>
        <dt className="gain-label">Gain</dt>
        <dd>{archived || addHref === null
          ? <span className="investment-fact-muted">Not yet known</span>
          : <Link className="investment-fact-link" href={addHref} scroll={false}>{addLabel}</Link>}</dd>
      </div>
    );
  }
  return null;
}

// Inspector for an investment account (#107): current value, update or first value, and value history.
function InvestmentInspectorView({ props, account }: { props: Props; account: TrackedAccount }) {
  const closeHref = accountsHref();
  const state = props.investments?.find((candidate) => candidate.accountId === account.id);
  const archived = account.status === "archived";
  // Transfers since the value are shown only when there are some; a zero sum is not a transfer.
  const hasTransfersSince = Boolean(state?.transfersSince) && Number(state?.transfersSince) !== 0;
  const notice = props.notice ? <p className="account-workspace-notice" role="status">{NOTICE_TEXT[props.notice]}</p> : null;
  const gainState = props.investmentGain;
  const investedHref = accountsHref(account.id, "invested");

  return (
    <div className="account-inspector-scroll">
      <header className="account-inspector-header">
        <div>
          <p>Investment · {account.currencyCode}{archived ? " · archived" : ""}</p>
          <h2 data-inspector-heading tabIndex={-1}>{account.name}</h2>
        </div>
        <Link aria-label="Close account inspector" className="account-inspector-close" data-confirm-discard="true" href={closeHref} scroll={false}><span aria-hidden="true">×</span></Link>
      </header>
      {notice}
      {!state ? (
        <p className="account-movements-alert" role="alert">Investment values could not be loaded. Try again after the account service is available.</p>
      ) : (
        <>
          <section aria-label="Current account value" className="account-inspector-balance">
            <p>Current value</p>
            {state.hasValue && state.balance !== null && state.valuedOn !== null ? (
              <>
                <strong>{formatMoney(state.balance, account.currencyCode)}</strong>
                <span>Value as of {formatOpeningDate(state.valuedOn)}{hasTransfersSince && " · + transfers since"}</span>
              </>
            ) : (
              <>
                <strong>No value yet</strong>
                <span>Contributions are not a value. Add a first value to track this account.</span>
              </>
            )}
            {state.stale && <span className="investment-stale-note"><StaleChip /> The latest value is more than 30 days old.</span>}
            {state.hasValue && gainState !== null && (
              <dl className="investment-facts">
                <div>
                  <dt>Cost</dt>
                  {gainState === "unavailable"
                    ? <dd className="investment-fact-muted">Unavailable</dd>
                    : gainState.cost === null
                      ? <dd className="investment-fact-muted">Not yet known</dd>
                      : <dd>{formatMoney(gainState.cost, account.currencyCode)}</dd>}
                </div>
                {gainState !== "unavailable" && <InspectorGainRow addHref={investedHref} addLabel="Add invested so far to see gain" archived={archived} gain={gainState} />}
              </dl>
            )}
          </section>
          {!archived && props.investing && (
            <section aria-labelledby="invested-so-far-title" className="account-inspector-section">
              <h3 id="invested-so-far-title">Invested so far</h3>
              <InvestedSoFarForm
                accountId={account.id}
                currencyCode={account.currencyCode}
                defaultDate={state.localToday}
                investedSoFar={state.investedSoFar}
                investedSoFarOn={state.investedSoFarOn}
              />
            </section>
          )}
          {!archived && (state.hasValue ? (
            <section aria-labelledby="investment-update-title" className="account-inspector-section">
              <h3 id="investment-update-title">Update value</h3>
              <InvestmentValueForm accountId={account.id} currencyCode={account.currencyCode} defaultDate={state.localToday} firstValue={false} />
            </section>
          ) : (
            <section aria-labelledby="investment-first-title" className="account-inspector-section">
              <h3 id="investment-first-title">First value</h3>
              <InvestmentValueForm accountId={account.id} currencyCode={account.currencyCode} defaultDate={state.localToday} firstValue />
            </section>
          ))}
          {state.hasValue && (
            <section aria-labelledby="investment-history-title" className="account-inspector-movements">
              <h3 id="investment-history-title">Value history</h3>
              {props.valuations === null ? (
                <p className="account-movements-alert" role="alert">Value history could not be loaded. Try again after the account service is available.</p>
              ) : (
                <InvestmentHistory account={account} archived={archived} movements={props.movements} valuations={props.valuations} />
              )}
            </section>
          )}
          <section aria-label="Account actions" className="account-inspector-actions">
            <h3>Record a movement</h3>
            {!archived ? <div>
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
              <div><dt>Include in net worth</dt><dd>{account.includeInAssets ? "On" : "Off"}</dd></div>
              {state.investedSoFar !== null && state.investedSoFarOn !== null && (
                <div><dt>Invested so far</dt><dd>{formatMoney(state.investedSoFar, account.currencyCode)} from {formatOpeningDate(state.investedSoFarOn)}</dd></div>
              )}
            </dl>
            {!archived && <Link className="account-settings-edit-link" href={investedHref} scroll={false}>{state.investedSoFar === null ? "Add invested so far" : "Change invested so far"}</Link>}
          </details>
        </>
      )}
    </div>
  );
}

// Gold (#110): the value is grams held times the latest price on or before today, with the holding and the entries below.
// The cost and gain (#111) sit in the value block; a cost that is not known links to the entry that needs a total paid.
function GoldInspectorView({ props, account }: { props: Props; account: TrackedAccount }) {
  const closeHref = accountsHref();
  const state = props.investments?.find((candidate) => candidate.accountId === account.id);
  const entries = props.goldEntries;
  const archived = account.status === "archived";
  const notice = props.notice ? <p className="account-workspace-notice" role="status">{NOTICE_TEXT[props.notice]}</p> : null;

  return (
    <div className="account-inspector-scroll">
      <header className="account-inspector-header">
        <div>
          <p>Gold · JPY{archived ? " · archived" : ""}</p>
          <h2 data-inspector-heading tabIndex={-1}>{account.name}</h2>
        </div>
        <Link aria-label="Close account inspector" className="account-inspector-close" data-confirm-discard="true" href={closeHref} scroll={false}><span aria-hidden="true">×</span></Link>
      </header>
      {notice}
      {!state || entries === null ? (
        <p className="account-movements-alert" role="alert">Gold values could not be loaded. Try again after the account service is available.</p>
      ) : (
        <GoldInspectorBody account={account} archived={archived} entries={entries} gainState={props.investmentGain} openGoldEntryId={props.openGoldEntryId} state={state} />
      )}
      <section aria-label="Account actions" className="account-inspector-actions">
        <h3>Record a movement</h3>
        {!archived ? <div>
          <Link href="/transactions?create=transfer" scroll={false}>Transfer</Link>
          <Link href="/transactions?create=adjustment" scroll={false}>Adjust balance</Link>
        </div> : <p>This account is archived and cannot receive new activity.</p>}
      </section>
      <details className="account-inspector-settings">
        <summary><span>Account settings</span><span>Rename, archive, or delete</span></summary>
        <Link className="account-settings-edit-link" data-confirm-discard="true" href={accountsHref(account.id, "edit")} scroll={false}>Edit account details</Link>
        <dl>
          <div><dt>Account type</dt><dd>{KIND_LABELS[account.accountKind]}</dd></div>
          <div><dt>Include in net worth</dt><dd>{account.includeInAssets ? "On" : "Off"}</dd></div>
        </dl>
      </details>
    </div>
  );
}

function GoldInspectorBody({ account, archived, entries, gainState, openGoldEntryId, state }: {
  account: TrackedAccount;
  archived: boolean;
  entries: GoldEntryRecord[];
  gainState: AccountGain | "unavailable" | null;
  openGoldEntryId: string | null;
  state: InvestmentAccountState;
}) {
  const localToday = state.localToday;
  const grams = milligramsToGrams(gramsHeldOn(entries, localToday));
  const latest = latestPriceUpdate(entries);
  const hasStarting = entries.some((entry) => entry.kind === "starting");
  const hasValue = state.hasValue && state.balance !== null && state.valuedOn !== null;
  // The earliest entry without a total paid, when the cost is unknown (#111). Its row gets the "No price" marker.
  const unknownEntry = gainState !== null && gainState !== "unavailable" ? gainState.unknownEntry : null;
  // Until a starting holding exists only the Starting holding form shows (#110 review S1, design-system gold inspector).
  const sections = goldInspectorSections({ hasStarting, archived });

  return (
    <>
      {sections.valueBlock && <section aria-label="Current gold value" className="account-inspector-balance">
        <p>Current value</p>
        {hasValue ? (
          <>
            <strong>{formatMoney(state.balance ?? "0", account.currencyCode)}</strong>
            <span>Value as of {formatOpeningDate(state.valuedOn ?? localToday)}</span>
          </>
        ) : (
          <>
            <strong>No value yet</strong>
            <span>{hasStarting ? "Add a price update to value this holding." : "Add a starting holding to start tracking this gold."}</span>
          </>
        )}
        {state.stale && <span className="investment-stale-note"><StaleChip /> The latest price is more than 30 days old.</span>}
        <dl className="investment-facts">
          <div><dt>Grams held</dt><dd>{grams} g</dd></div>
          <div>
            <dt>Latest price per gram</dt>
            <dd>{latest ? <>{formatMoney(latest.pricePerGram ?? "0", account.currencyCode)} · {formatOpeningDate(latest.occurredOn)}</> : "No price yet"}</dd>
          </div>
          {hasValue && gainState !== null && (gainState === "unavailable" ? (
            <div><dt>Cost</dt><dd className="investment-fact-muted">Unavailable</dd></div>
          ) : (
            <>
              <div>
                <dt>Cost</dt>
                {gainState.cost === null
                  ? <dd className="investment-fact-clay">Incomplete</dd>
                  : <dd>{formatMoney(gainState.cost, account.currencyCode)}</dd>}
              </div>
              <InspectorGainRow
                addHref={unknownEntry ? goldAddPriceHref(account.id, unknownEntry.id) : null}
                addLabel={GOLD_ADD_PRICE_LABEL}
                archived={archived}
                gain={gainState}
              />
            </>
          ))}
        </dl>
        <p className="account-field-help">Transfers into or out of this account move money but do not change its value.</p>
      </section>}
      {sections.startingForm && (
        <section aria-labelledby="gold-starting-title" className="account-inspector-section">
          <h3 id="gold-starting-title">Starting holding</h3>
          <GoldEntryForm accountId={account.id} defaultDate={localToday} kind="starting" />
        </section>
      )}
      {sections.addEntry && (
        <section aria-labelledby="gold-add-title" className="account-inspector-section">
          <h3 id="gold-add-title">Add entry</h3>
          <GoldAddEntry accountId={account.id} defaultDate={localToday} entries={entries} />
        </section>
      )}
      {sections.entriesList && (
        <section aria-labelledby="gold-entries-title" className="account-inspector-movements">
          <h3 id="gold-entries-title">Entries</h3>
          {entries.length === 0 ? (
            <p className="account-movements-empty">No entries yet. Grams and price updates appear here, newest first.</p>
          ) : (
            <ol className="account-movement-list">
              {entries.map((entry) => (
                <GoldEntryRow
                  accountId={account.id}
                  archived={archived}
                  currencyCode={account.currencyCode}
                  entries={entries}
                  entry={entry}
                  key={`${entry.id}:${entry.updatedAt}:${entry.id === openGoldEntryId ? "open" : "closed"}`}
                  noPrice={entry.id === unknownEntry?.id}
                  startEditing={!archived && entry.id === openGoldEntryId}
                />
              ))}
            </ol>
          )}
        </section>
      )}
    </>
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
      {account.status === "active" ? <AccountSettingsForm accountId={account.id} includeInAssets={account.includeInAssets} key={account.id} name={account.name} /> : <p className="account-movements-alert" role="note">Archived accounts are read-only. Their name and net worth preference cannot be changed here.</p>}
      {account.status === "active" && <section className="account-inspector-danger"><h3>Archive account</h3><p>Keep the account and its history, but make it read-only and unavailable for new activity.</p><ArchiveAccountForm accountId={account.id} accountName={account.name} /></section>}
      <section className="account-inspector-danger"><h3>Delete unused account</h3><p>Deletion is available only when no transactions, payment methods, or other records depend on this account.</p><DeleteAccountForm accountId={account.id} accountName={account.name} /></section>
    </div>
  );

  if (account.accountKind === "investment") return <InvestmentInspectorView account={account} key={account.id} props={props} />;
  if (account.accountKind === "gold") return <GoldInspectorView account={account} key={account.id} props={props} />;

  return (
    <div className="account-inspector-scroll">
      <header className="account-inspector-header"><div><p>{KIND_LABELS[account.accountKind]} · {account.currencyCode}{account.status === "archived" ? " · archived" : ""}</p><h2 data-inspector-heading tabIndex={-1}>{account.name}</h2></div><Link aria-label="Close account inspector" className="account-inspector-close" data-confirm-discard="true" href={closeHref} scroll={false}><span aria-hidden="true">×</span></Link></header>
      {notice}
      <section aria-label="Current account balance" className="account-inspector-balance">
        <p>Current native-currency balance</p>
        <strong>{formatEffectiveBalance(account.balance, account.currencyCode)}</strong>
        <span>{account.balance === null ? `Tracking begins ${formatOpeningDate(account.openingAsOf)}` : `As of ${formatBalanceAsOf(account.asOf)}`}</span>
        <small>{account.includeInAssets ? "Included in net worth · native currency only" : "Excluded from net worth"}</small>
      </section>
      <section aria-labelledby="account-movements-title" className="account-inspector-movements">
        <div className="account-inspector-section-heading"><div><p>Latest recorded activity · up to 50 rows</p><h3 id="account-movements-title">Actual movements</h3></div><Link href="/transactions" scroll={false}>All transactions</Link></div>
        <p className="account-movements-history-note">Recorded history may include voided or future-dated entries excluded from the current balance. A later investment valuation can supersede earlier ledger entries.</p>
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
      </details>
    </div>
  );
}

export function AccountsWorkspace(props: Props) {
  const account = props.accounts?.find((candidate) => candidate.id === props.selectedId) ?? null;
  const inspectorOpen = Boolean(props.selectedId || props.creating);
  const list = <AccountsList accounts={props.accounts} creating={props.creating} goldSummaries={props.goldSummaries} investmentStates={props.investments} notice={props.notice} selectedId={props.selectedId} />;
  const inspector = <AccountInspector account={account} props={props} />;
  return (
    <AppShell activeSection="accounts" showAddTransaction>
      <MasterDetailFrame inspector={inspector} inspectorLabel="Account inspector" inspectorOpen={inspectorOpen} list={list} listLabel="Accounts" />
    </AppShell>
  );
}
