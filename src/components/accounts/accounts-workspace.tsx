import Link from "next/link";
import { AppShell, Icon } from "@/components/app-shell";
import { AccountForm } from "@/components/accounts/account-form";
import { AccountSettingsForm, ArchiveAccountForm, DeleteAccountForm } from "@/components/accounts/account-settings-form";
import { InvestedSoFarForm, InvestmentValueForm, ValuationHistoryRow } from "@/components/accounts/investment-value-forms";
import { GoldAddEntry, GoldEntryForm, GoldEntryRow } from "@/components/accounts/gold-entry-forms";
import type { GoldEntryRecord } from "@/lib/gold/repository";
import { gramsHeldOn, latestPriceUpdate, milligramsToGrams } from "@/lib/gold/ledger";
import { GOLD_ADD_PRICE_LABEL, goldAddPriceHref, goldInspectorSections, type GoldAccountSummary } from "@/lib/gold/summary";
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
import { AccountsList, NOTICE_TEXT, accountsHref, type AccountNotice } from "@/components/accounts/accounts-list";
import { Fragment, type ReactNode } from "react";
import { Amount, AmountVisibilityRoot } from "@/components/dashboard/amount-visibility";
import type { AccountsListModel } from "@/lib/accounts/list-model";

type Notice = AccountNotice;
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
  // The Accounts list model (#135): the Estimated net worth and every row, from the Dashboard's rules; null when accounts failed.
  listModel: AccountsListModel | null;
  // The per-device amount visibility (the Dashboard's eye setting), read on the server so the first paint is right.
  amountsHidden: boolean;
};

const KIND_LABELS = { bank: "Bank", cash: "Cash", investment: "Investment ledger", gold: "Gold" } as const;

function StaleChip({ label = "Stale" }: { label?: string }) {
  return <span className="investment-stale-chip">{label}</span>;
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
  // The counterpart's amount goes through Amount, so the amount toggle hides it (#135).
  const transferDetail: ReactNode = movement.counterpart
    ? <>{`${movement.amount.startsWith("-") ? "To" : "From"} ${accounts.get(movement.counterpart.accountId) ?? "another account"} · `}<Amount>{formatSignedAmount(movement.counterpart.amount, movement.counterpart.currencyCode)}</Amount></>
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
        {/* The parts are nodes, not strings: a node joined with " · " would print [object Object]. */}
        <span>{[transferDetail, movementStatus].filter(Boolean).map((part, index) => <Fragment key={index}>{index > 0 ? " · " : null}{part}</Fragment>)}</span>
      </div>
      <div className="account-movement-value">
        <strong><Amount>{formatSignedAmount(movement.amount, movement.currencyCode)}</Amount></strong>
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
              <strong><Amount>{formatSignedAmount(item.movement.amount, item.movement.currencyCode)}</Amount></strong>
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
                <strong><Amount>{formatMoney(state.balance, account.currencyCode)}</Amount></strong>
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
                      : <dd><Amount>{formatMoney(gainState.cost, account.currencyCode)}</Amount></dd>}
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
              <div><dt>Opening balance</dt><dd><Amount>{formatMoney(account.openingBalance, account.currencyCode)}</Amount></dd></div>
              <div><dt>Opening date</dt><dd>{formatOpeningDate(account.openingAsOf)}</dd></div>
              <div><dt>Account type</dt><dd>{KIND_LABELS[account.accountKind]}</dd></div>
              <div><dt>Include in net worth</dt><dd>{account.includeInAssets ? "On" : "Off"}</dd></div>
              {state.investedSoFar !== null && state.investedSoFarOn !== null && (
                <div><dt>Invested so far</dt><dd><Amount>{formatMoney(state.investedSoFar, account.currencyCode)}</Amount> from {formatOpeningDate(state.investedSoFarOn)}</dd></div>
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
            <strong><Amount>{formatMoney(state.balance ?? "0", account.currencyCode)}</Amount></strong>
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
            <dd>{latest ? <><Amount>{formatMoney(latest.pricePerGram ?? "0", account.currencyCode)}</Amount> · {formatOpeningDate(latest.occurredOn)}</> : "No price yet"}</dd>
          </div>
          {hasValue && gainState !== null && (gainState === "unavailable" ? (
            <div><dt>Cost</dt><dd className="investment-fact-muted">Unavailable</dd></div>
          ) : (
            <>
              <div>
                <dt>Cost</dt>
                {gainState.cost === null
                  ? <dd className="investment-fact-clay">Incomplete</dd>
                  : <dd><Amount>{formatMoney(gainState.cost, account.currencyCode)}</Amount></dd>}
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
          <div><dt>Opening balance</dt><dd><Amount>{formatMoney(account.openingBalance, account.currencyCode)}</Amount></dd></div>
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
  const list = <AccountsList accounts={props.accounts} creating={props.creating} model={props.listModel} notice={props.notice} selectedId={props.selectedId} />;
  const inspector = <AccountInspector account={account} props={props} />;
  return (
    <AmountVisibilityRoot initialHidden={props.amountsHidden}>
      <AppShell activeSection="accounts">
        {/* #135: no account selected, the list is the page (full width, the page scrolls); a selected account keeps the inspector pane. */}
        <MasterDetailFrame className="accounts-frame" inspector={inspector} inspectorLabel="Account inspector" inspectorOpen={inspectorOpen} list={list} listLabel="Accounts" pageScroll={!inspectorOpen} />
      </AppShell>
    </AmountVisibilityRoot>
  );
}
