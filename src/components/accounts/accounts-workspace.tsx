import Link from "next/link";
import { AppShell } from "@/components/app-shell";
import { AccountForm } from "@/components/accounts/account-form";
import { AccountDrawer } from "@/components/accounts/account-drawer";
import { AccountIncludeSwitch } from "@/components/accounts/account-include-switch";
import { AccountSettingsSection } from "@/components/accounts/account-settings-section";
import { InvestedSoFarForm, InvestmentValueForm, ValuationHistoryRow } from "@/components/accounts/investment-value-forms";
import { GoldAddEntry, GoldEntryForm, GoldEntryRow } from "@/components/accounts/gold-entry-forms";
import type { GoldEntryRecord } from "@/lib/gold/repository";
import { gramsHeldOn, latestPriceUpdate, milligramsToGrams } from "@/lib/gold/ledger";
import { GOLD_ADD_PRICE_LABEL, goldAddPriceHref, goldInspectorSections, type GoldAccountSummary } from "@/lib/gold/summary";
import { MasterDetailFrame } from "@/components/master-detail-frame";
import type { AccountMovement, AccountMovementResult } from "@/lib/accounts/movement-history";
import type { AccountWithAppearance, TrackedAccount } from "@/lib/accounts/repository";
import { formatEffectiveBalance, formatOpeningDate } from "@/lib/accounts/presentation";
import { formatMoney, supportedCurrencies } from "@/lib/accounts/money";
import { ACCOUNT_KIND_LABELS, accountDrawerActions, accountDrawerSubtitle, formatDrawerAsOfDate } from "@/lib/accounts/drawer-view";
import { OpeningCorrectionForm } from "@/components/accounts/opening-correction-form";
import { canCorrectOpening, type LatestTypedValue, type OpeningCorrection } from "@/lib/accounts/opening-correction";
import { InspectorGainValue } from "@/components/investments/gain-text";
import type { AccountGain } from "@/lib/investments/gain";
import type { InvestmentAccountState, InvestmentValuation } from "@/lib/investments/repository";
import { valuationRowKey } from "@/lib/investments/valuation-state.ts";
import { formatSignedAmount, formatTransactionDate } from "@/lib/transactions/presentation";
import { AccountTile } from "@/components/accounts/account-tile";
import { AccountsList, NOTICE_TEXT, accountsHref, type AccountNotice } from "@/components/accounts/accounts-list";
import { Fragment, type ReactNode } from "react";
import { Amount, AmountVisibilityRoot } from "@/components/dashboard/amount-visibility";
import type { AccountRowModel, AccountsListModel } from "@/lib/accounts/list-model";
import { UpdateValuePanel } from "@/components/accounts/update-value-panel";
import { LimitedRows } from "@/components/accounts/limited-rows";
import { Disclosure } from "@/components/ui/disclosure";

type Props = {
  email: string | null;
  ownerId: string;
  accounts: AccountWithAppearance[] | null;
  selectedId: string | null;
  creating: boolean;
  editing: boolean;
  movements: AccountMovementResult | null;
  defaultDate: string;
  notice: AccountNotice;
  // Investment values (#107). null when the value read failed; the valuation history is loaded for the selected account only.
  investments: InvestmentAccountState[] | null;
  valuations: InvestmentValuation[] | null;
  // Investment or gold gain (#109, #111) for the selected account: its cost and gain, or "unavailable" when the cost could not
  // be read.
  investmentGain: AccountGain | "unavailable" | null;
  // True when the owner is setting invested so far from the drawer (?invested=1).
  investing: boolean;
  // Gold entries (#110) of the selected gold account, newest first; null when they could not be read.
  goldEntries: GoldEntryRecord[] | null;
  // The gold entry whose edit form the add-price link opens (#111); null when the link is not in use.
  openGoldEntryId: string | null;
  // The typed value whose edit form the correction note's link opens (#285); null when the link is not in use.
  openValuationId: string | null;
  // Gold summaries (#110 review item 4): grams held and entry count of every gold account; null when the read failed.
  goldSummaries: GoldAccountSummary[] | null;
  // The Accounts list model (#135): the Estimated net worth and every row, from the Dashboard's rules; null when accounts failed.
  listModel: AccountsListModel | null;
  // The per-device amount visibility (the Dashboard's eye setting), read on the server so the first paint is right.
  amountsHidden: boolean;
  // Opening corrections (#285) of the selected account, newest first; null when they could not be read.
  openingCorrections: OpeningCorrection[] | null;
  // The owner's timezone and today's date: the history's dates and the correction form's limit.
  timezone: string;
  today: string;
  // True when the owner is correcting the opening balance from the drawer (?correct=1).
  correcting: boolean;
};

// The account's row in the Accounts list model: the same conversion and stale flags the list shows.
function listRowFor(props: Props, accountId: string): AccountRowModel | null {
  return props.listModel?.groups.flatMap((group) => group.rows).find((row) => row.id === accountId) ?? null;
}

function StaleChip({ label = "Stale" }: { label?: string }) {
  return <span className="investment-stale-chip">{label}</span>;
}

// The movement rows of an account, newest first: the latest 3 when the disclosure is open. The caller adds the link to
// Transactions after them (#136), so every movement stays reachable.
function MovementRows({ movementResult, accounts, asOf }: { movementResult: AccountMovementResult | null; accounts: TrackedAccount[]; asOf: string }) {
  if (movementResult === null) return <div className="account-movements-empty"><h3>No recorded movements</h3><p>Transfers, settlements, income, expenses, and adjustments appear here after they affect this account.</p></div>;
  if (!movementResult.ok) return <p className="tx-notice" role="alert">Account movements are unavailable. The balance above remains the stored account balance.</p>;
  if (movementResult.value.length === 0) return <div className="account-movements-empty"><h3>No recorded movements</h3><p>The opening snapshot is the current balance baseline. No historical activity has been reconstructed.</p></div>;

  const accountNames = new Map(accounts.map((account) => [account.id, account.name]));
  return (
    <LimitedRows rows={movementResult.value.map((movement) => ({
      key: `${movement.transactionId}:${movement.recordedAt}`,
      node: <AccountMovementRow accounts={accountNames} asOf={asOf} movement={movement} />,
    }))}
    />
  );
}

// Actual movements (#136): collapsed by default, the latest 3 when open, and always ends with See all in Transactions.
function ActualMovements({ account, accounts, asOf, movementResult }: { account: TrackedAccount; accounts: TrackedAccount[]; asOf: string; movementResult: AccountMovementResult | null }) {
  const count = movementResult?.ok ? movementResult.value.length : undefined;
  return (
    <section aria-label="Actual movements" className="account-drawer-section">
      <Disclosure count={count} title="Actual movements">
        <p className="account-movements-history-note">Recorded history may include voided or upcoming entries excluded from the current balance. A later investment valuation can supersede earlier ledger entries.</p>
        <MovementRows accounts={accounts} asOf={asOf} movementResult={movementResult} />
        <Link className="account-drawer-see-all" data-confirm-discard="true" href={`/transactions?account=${account.id}`} scroll={false}>See all in Transactions</Link>
      </Disclosure>
    </section>
  );
}

function AccountMovementRow({ movement, accounts, asOf }: { movement: AccountMovement; accounts: Map<string, string>; asOf: string }) {
  const isUpcoming = movement.status === "posted" && Date.parse(movement.occurredAt) > Date.parse(asOf);
  // The counterpart's amount goes through Amount, so the amount toggle hides it (#135).
  const transferDetail: ReactNode = movement.counterpart
    ? <>{`${movement.amount.startsWith("-") ? "To" : "From"} ${accounts.get(movement.counterpart.accountId) ?? "another account"} · `}<Amount>{formatSignedAmount(movement.counterpart.amount, movement.counterpart.currencyCode)}</Amount></>
    : movement.kind === "balance_adjustment" ? "Audited balance adjustment"
      : movement.kind === "card_settlement" ? "Card settlement · excluded from spending"
        : movement.kind === "transfer" ? "Own-account transfer"
          : movement.kind === "expense" ? "Expense" : "Income";
  const movementStatus = [
    movement.status === "voided" ? "Voided" : null,
    movement.status === "voided" || isUpcoming ? "Excluded from current balance" : null,
  ].filter(Boolean).join(" · ");
  return (
    <li className={movement.status === "voided" ? "is-voided" : ""}>
      <div className="account-movement-main">
        <strong>{movement.description}</strong>
        {/* The parts are nodes, not strings: a node joined with " · " would print [object Object]. */}
        <span>{[transferDetail, movementStatus].filter(Boolean).map((part, index) => <Fragment key={index}>{index > 0 ? " · " : null}{part}</Fragment>)}</span>
        {isUpcoming && <span className="tx-upcoming-tag">Upcoming</span>}
      </div>
      <div className="account-movement-value">
        <strong><Amount>{formatSignedAmount(movement.amount, movement.currencyCode)}</Amount></strong>
        <span>{formatTransactionDate(movement.occurredOn)}</span>
      </div>
    </li>
  );
}

// The typed value the account's value comes from: the one with the latest date (#285). Null when there is none or it did not load.
function latestTypedValue(valuations: InvestmentValuation[] | null): LatestTypedValue | null {
  if (!valuations || valuations.length === 0) return null;
  const latest = valuations.reduce((best, valuation) => (valuation.valuedOn > best.valuedOn ? valuation : best));
  return { id: latest.id, valuedOn: latest.valuedOn, valueAmount: latest.valueAmount };
}

// Value history (#136): the typed values, newest first, editable while the account is active. Transfers are in Actual movements.
function ValueHistory({ account, valuations, archived, openValuationId }: {
  account: TrackedAccount;
  valuations: InvestmentValuation[];
  archived: boolean;
  openValuationId: string | null;
}) {
  const sorted = [...valuations].sort((left, right) => right.valuedOn.localeCompare(left.valuedOn));
  return (
    <LimitedRows initialShowAll={openValuationId !== null} showAllLabel="See all valuations" rows={sorted.map((valuation) => ({
      // The key changes on every save, so an edited row remounts closed. The open one remounts open once more (#285).
      key: `${valuationRowKey(valuation)}:${valuation.id === openValuationId ? "open" : "closed"}`,
      node: (
        <ValuationHistoryRow
          accountId={account.id}
          archived={archived}
          currencyCode={account.currencyCode}
          startEditing={!archived && valuation.id === openValuationId}
          valuationId={valuation.id}
          valueAmount={valuation.valueAmount}
          valuedOn={valuation.valuedOn}
        />
      ),
    }))}
    />
  );
}

// The Gain row of the drawer's facts (#109, #111): the gain, or the reason there is none. A cost that is not known links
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
          : <Link className="investment-fact-link" data-confirm-discard="true" href={addHref} scroll={false}>{addLabel}</Link>}</dd>
      </div>
    );
  }
  return null;
}

// Actions (#136 ticket): a vertical list, one per row. Archived accounts have none.
function ActionList({ archived }: { archived: boolean }) {
  const actions = accountDrawerActions({ archived });
  if (archived) return <p className="account-drawer-note">This account is archived and cannot receive new activity.</p>;
  return (
    <section aria-label="Account actions" className="account-drawer-actions">
      <ul>
        {actions.map((action) => (
          <li key={action.key}>
            <Link data-confirm-discard="true" href={action.href} scroll={false}>
              <svg aria-hidden="true" className="account-drawer-action-icon" fill="none" focusable="false" height="16" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" viewBox="0 0 24 24" width="16">
                {action.key === "transfer"
                  ? <><path d="M7 7h11l-3-3" /><path d="M17 17H6l3 3" /></>
                  : <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />}
              </svg>
              {action.label}
              <svg aria-hidden="true" className="account-drawer-chevron" fill="none" focusable="false" height="16" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" viewBox="0 0 24 24" width="16">
                <path d="m9 6 6 6-6 6" />
              </svg>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

// The yen line of a foreign-currency balance or value (#136 mockup), from the list's own conversion: ≈ ¥, the stale rate
// chip, or the rate-missing note. Nothing for yen accounts, archived accounts and excluded accounts (not converted).
function ForeignConversion({ row }: { row: AccountRowModel | null }) {
  if (!row || row.currencyCode === "JPY") return null;
  if (row.conversion === "rate-missing") return <p className="account-drawer-note is-amber">Rate missing · not in net worth. No ¥ value is shown.</p>;
  if (row.conversion !== "converted" || row.jpyValue === null) return null;
  return (
    <>
      <p className="account-drawer-note">≈ <Amount>{formatMoney(row.jpyValue, "JPY")}</Amount></p>
      {row.rateStale && <p className="account-drawer-note"><span className="account-chip account-chip-stale">Stale rate</span></p>}
    </>
  );
}

// Investment account (#107): current value, update or first value, value history and the movements it shares with the ledger.
function InvestmentBody({ props, account }: { props: Props; account: AccountWithAppearance }) {
  const state = props.investments?.find((candidate) => candidate.accountId === account.id);
  const row = listRowFor(props, account.id);
  const archived = account.status === "archived";
  // Transfers since the value are shown only when there are some; a zero sum is not a transfer.
  const hasTransfersSince = Boolean(state?.transfersSince) && Number(state?.transfersSince) !== 0;
  const gainState = props.investmentGain;
  const investedHref = accountsHref(account.id, "invested");

  if (!state) {
    return <p className="tx-notice" role="alert">Investment values could not be loaded. Try reloading the page.</p>;
  }
  return (
    <>
      {!archived && <AccountIncludeSwitch accountId={account.id} included={account.includeInAssets} />}
      <section aria-label="Current account value" className="account-drawer-balance">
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
        <ForeignConversion row={row} />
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
        {!archived && state.hasValue && (
          <UpdateValuePanel accountId={account.id} currencyCode={account.currencyCode} currentValue={state.balance} defaultDate={state.localToday} key={`${props.notice ?? ""}:${state.valuedOn ?? ""}:${state.balance ?? ""}`} />
        )}
      </section>
      {!archived && props.investing && (
        <section aria-labelledby="invested-so-far-title" className="account-drawer-block">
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
      {!archived && !state.hasValue && (
        <section aria-labelledby="investment-first-title" className="account-drawer-block">
          <h3 id="investment-first-title">First value</h3>
          <InvestmentValueForm accountId={account.id} currencyCode={account.currencyCode} defaultDate={state.localToday} firstValue />
        </section>
      )}
      {state.hasValue && (
        <section aria-label="Value history" className="account-drawer-section">
          {/* Keyed on the open value: the disclosure keeps its own state, so a link that opens a value (?value=) must remount it open. */}
          <Disclosure key={props.openValuationId ?? "list"} count={props.valuations?.length} defaultOpen={props.openValuationId !== null} title="Value history">
            {props.valuations === null ? (
              <p className="tx-notice" role="alert">Value history could not be loaded. Try reloading the page.</p>
            ) : (
              <ValueHistory account={account} archived={archived} openValuationId={props.openValuationId} valuations={props.valuations} />
            )}
          </Disclosure>
        </section>
      )}
      <ActualMovements account={account} accounts={props.accounts ?? []} asOf={account.asOf} movementResult={props.movements} />
      <ActionList archived={archived} />
      <AccountSettingsSection
        account={account}
        corrections={props.openingCorrections}
        defaultOpen={props.editing}
        timezone={props.timezone}
        extraAction={!archived && <Link className="account-drawer-see-all" data-confirm-discard="true" href={investedHref} scroll={false}>{state.investedSoFar === null ? "Add invested so far" : "Change invested so far"}</Link>}
        extraRows={state.investedSoFar !== null && state.investedSoFarOn !== null && (
          <div><dt>Invested so far</dt><dd><Amount>{formatMoney(state.investedSoFar, account.currencyCode)}</Amount> from {formatOpeningDate(state.investedSoFarOn)}</dd></div>
        )}
      />
    </>
  );
}

// Gold (#110): the value is grams held times the latest price on or before today, with the holding and the entries below.
// The cost and gain (#111) sit in the value block; a cost that is not known links to the entry that needs a total paid.
function GoldBody({ props, account }: { props: Props; account: AccountWithAppearance }) {
  const state = props.investments?.find((candidate) => candidate.accountId === account.id);
  const entries = props.goldEntries;
  const archived = account.status === "archived";

  if (!state || entries === null) {
    return <p className="tx-notice" role="alert">Gold values could not be loaded. Try reloading the page.</p>;
  }
  return (
    <>
      {!archived && <AccountIncludeSwitch accountId={account.id} included={account.includeInAssets} />}
      <GoldBodySections account={account} archived={archived} entries={entries} gainState={props.investmentGain} openGoldEntryId={props.openGoldEntryId} state={state} />
      <ActionList archived={archived} />
      <AccountSettingsSection account={account} defaultOpen={props.editing} />
    </>
  );
}

function GoldBodySections({ account, archived, entries, gainState, openGoldEntryId, state }: {
  account: AccountWithAppearance;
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
      {sections.valueBlock && <section aria-label="Current gold value" className="account-drawer-balance">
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
        <section aria-labelledby="gold-starting-title" className="account-drawer-block">
          <h3 id="gold-starting-title">Starting holding</h3>
          <GoldEntryForm accountId={account.id} defaultDate={localToday} kind="starting" />
        </section>
      )}
      {sections.addEntry && (
        <section aria-labelledby="gold-add-title" className="account-drawer-block">
          <h3 id="gold-add-title">Add entry</h3>
          <GoldAddEntry accountId={account.id} defaultDate={localToday} entries={entries} />
        </section>
      )}
      {sections.entriesList && (
        <section aria-label="Entries" className="account-drawer-section">
          {/* Keyed on the open entry: the disclosure keeps its own state, so a link that opens an entry (?entry=) must remount it open. */}
          <Disclosure key={openGoldEntryId ?? "list"} count={entries.length} defaultOpen={openGoldEntryId !== null} title="Entries">
            {entries.length === 0 ? (
              <p className="account-movements-empty">No entries yet. Grams and price updates appear here, newest first.</p>
            ) : (
              <LimitedRows showAllLabel="See all entries" initialShowAll={openGoldEntryId !== null} rows={entries.map((entry) => ({
                key: `${entry.id}:${entry.updatedAt}:${entry.id === openGoldEntryId ? "open" : "closed"}`,
                node: (
                  <GoldEntryRow
                    accountId={account.id}
                    archived={archived}
                    currencyCode={account.currencyCode}
                    entries={entries}
                    entry={entry}
                    noPrice={entry.id === unknownEntry?.id}
                    startEditing={!archived && entry.id === openGoldEntryId}
                  />
                ),
              }))}
              />
            )}
          </Disclosure>
        </section>
      )}
    </>
  );
}

// Bank and cash accounts: the current native balance, the real movements, the actions and the settings.
function BankBody({ props, account }: { props: Props; account: AccountWithAppearance }) {
  const archived = account.status === "archived";
  return (
    <>
      {!archived && <AccountIncludeSwitch accountId={account.id} included={account.includeInAssets} />}
      <section aria-label="Current account balance" className="account-drawer-balance">
        <p>Current balance</p>
        <strong>{formatEffectiveBalance(account.balance, account.currencyCode)}</strong>
        <span>{account.balance === null ? `Tracking begins ${formatOpeningDate(account.openingAsOf)}` : `As of ${formatDrawerAsOfDate(account.asOf)}`}</span>
      </section>
      <ActualMovements account={account} accounts={props.accounts ?? []} asOf={account.asOf} movementResult={props.movements} />
      <ActionList archived={archived} />
      <AccountSettingsSection account={account} corrections={props.openingCorrections} defaultOpen={props.editing} timezone={props.timezone} />
    </>
  );
}

// What the drawer shows for the current URL: the header (title and subtitle), the leading tile, the size and the body.
function drawerFor(props: Props, account: AccountWithAppearance | null): {
  open: boolean;
  title: string;
  subtitle?: string;
  leading?: ReactNode;
  size: "default" | "form";
  notice: ReactNode;
  body: ReactNode;
} {
  const notice = props.notice ? <p className={`${props.notice.endsWith("-failed") ? "tx-notice" : "cat-notice"} account-drawer-notice`} role="status">{NOTICE_TEXT[props.notice]}</p> : null;

  if (props.creating) return {
    open: true,
    title: "Add an account",
    subtitle: "Account setup",
    size: "form",
    notice: null,
    body: (
      <>
        <p className="account-drawer-intro">Enter a verified current balance. Tracking begins on the opening date; no past transactions are recreated.</p>
        <AccountForm currencies={supportedCurrencies()} defaultDate={props.defaultDate} />
      </>
    ),
  };

  if (!account) return {
    open: props.selectedId !== null,
    title: props.accounts === null ? "Accounts unavailable" : "Account unavailable",
    size: "default",
    notice: null,
    body: props.accounts === null ? (
      <div className="account-drawer-empty">
        <p>Account balances could not be loaded. Nothing was changed.</p>
        <Link className="account-drawer-back" href="/accounts" scroll={false}>Try again</Link>
      </div>
    ) : (
      <div className="account-drawer-empty">
        <p>This account may have been deleted or is no longer available to this owner.</p>
        <Link className="account-drawer-back" href={accountsHref()} scroll={false}>Back to accounts</Link>
      </div>
    ),
  };

  const archived = account.status === "archived";
  const subtitle = accountDrawerSubtitle({ kind: account.accountKind, currencyCode: account.currencyCode, archived, includeInAssets: account.includeInAssets });
  const leading = <AccountTile account={{ kind: account.accountKind, currencyCode: account.currencyCode, archived, icon: account.icon, tint: account.tint }} />;
  // Correct opening balance (#285): the drawer's form, from the link under the opening facts. Gold and archived accounts have none.
  if (props.correcting && canCorrectOpening(account)) {
    const state = props.investments?.find((candidate) => candidate.accountId === account.id);
    return {
      open: true,
      title: "Correct opening balance",
      subtitle: `${account.name} · ${ACCOUNT_KIND_LABELS[account.accountKind]} · ${account.currencyCode}`,
      leading,
      size: "form",
      notice: null,
      body: account.accountKind === "investment" && !state
        ? <p className="tx-notice" role="alert">Investment values could not be loaded. Try reloading the page.</p>
        : (
          <OpeningCorrectionForm
            account={{
              accountKind: account.accountKind,
              currencyCode: account.currencyCode,
              openingBalance: account.openingBalance,
              openingAsOf: account.openingAsOf,
              balance: account.balance,
              value: account.accountKind === "investment" && state?.hasValue ? state.balance : null,
            }}
            accountId={account.id}
            cancelHref={accountsHref(account.id, "edit")}
            key={account.id}
            latestValue={account.accountKind === "investment" ? latestTypedValue(props.valuations) : null}
            today={props.today}
          />
        ),
    };
  }

  const body = account.accountKind === "investment"
    ? <InvestmentBody account={account} props={props} />
    : account.accountKind === "gold"
      ? <GoldBody account={account} props={props} />
      : <BankBody account={account} props={props} />;
  return { open: true, title: account.name, subtitle, leading, size: "default", notice, body };
}

export function AccountsWorkspace(props: Props) {
  const account = props.accounts?.find((candidate) => candidate.id === props.selectedId) ?? null;
  const drawer = drawerFor(props, account);
  const list = <AccountsList accounts={props.accounts} creating={props.creating} model={props.listModel} notice={props.notice} selectedId={props.selectedId} />;
  return (
    <AmountVisibilityRoot initialHidden={props.amountsHidden}>
      <AppShell activeSection="accounts" wide>
        {/* #136: the drawer lays over the list, so the list keeps its width and position whether or not an account is open. */}
        <MasterDetailFrame
          className="accounts-frame"
          inspector={(
            <AccountDrawer closeHref={accountsHref()} leading={drawer.leading} open={drawer.open} size={drawer.size} subtitle={drawer.subtitle} title={drawer.title}>
              {drawer.notice}
              {drawer.body}
            </AccountDrawer>
          )}
          inspectorOpen={drawer.open}
          list={list}
          listLabel="Accounts"
        />
      </AppShell>
    </AmountVisibilityRoot>
  );
}
