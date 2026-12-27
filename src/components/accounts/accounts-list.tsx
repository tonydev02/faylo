import Link from "next/link";
import type { ReactNode } from "react";
import { Icon } from "@/components/app-shell";
import { includeAccountInNetWorthAction } from "@/app/accounts/actions";
import { Amount, AmountVisibilityToggle } from "@/components/dashboard/amount-visibility";
import { NetWorthNotes } from "@/components/dashboard/net-worth-notes";
import type { AccountGroupModel, AccountRowModel, AccountsListModel } from "@/lib/accounts/list-model";
import { formatMoney } from "@/lib/accounts/money";
import type { TrackedAccount } from "@/lib/accounts/repository";
import { goldGramsLabel } from "@/lib/gold/summary";

// The Accounts list (#135, mockup artifacts/accounts/Accounts.html). The list is server-rendered; the only client parts are
// the amount toggle and the ⚠ notes box, both shared with the Dashboard. Every amount renders through <Amount>, so the eye
// toggle hides it, and the two stay in one setting.

export type AccountNotice = "created" | "saved" | "archived" | "deleted" | "value-saved" | "value-deleted" | "invested-saved" | "gold-saved" | "gold-deleted" | "included" | "include-failed" | "excluded" | "exclude-failed" | null;

export const NOTICE_TEXT = {
  created: "Account created. The opening balance is a starting snapshot, not income or an expense.",
  saved: "Account changes saved.",
  archived: "Account archived. Its balance remains visible and read-only.",
  deleted: "Unused account deleted.",
  "value-saved": "Value saved. The balance uses the latest value and later transfers.",
  "value-deleted": "Value deleted. The balance now uses the remaining values.",
  "invested-saved": "Invested so far saved. Gain now uses this cost.",
  "gold-saved": "Gold entry saved. Grams held and the value use the entries and the latest price.",
  "gold-deleted": "Gold entry deleted. Grams held and the value are recalculated from the remaining entries.",
  included: "Account included in net worth. Estimated net worth now counts it.",
  "include-failed": "The account could not be included in net worth. Try again.",
  excluded: "Account excluded from net worth. Estimated net worth no longer counts it.",
  "exclude-failed": "The account could not be excluded from net worth. Try again.",
} as const;

export function accountsHref(selectedId?: string | null, state?: "create" | "edit" | "invested"): string {
  const query = new URLSearchParams();
  if (selectedId) query.set("selected", selectedId);
  if (state === "create") query.set("create", "account");
  if (state === "edit") query.set("edit", "1");
  if (state === "invested") query.set("invested", "1");
  return `/accounts${query.size ? `?${query.toString()}` : ""}`;
}

const KIND_LABELS = { bank: "Bank", cash: "Cash", investment: "Investment ledger", gold: "Gold" } as const;
// #135: one icon and one fixed tint per row, derived from data the list already has (no stored icon field): an archived
// account shows the archive icon; a non-JPY account the globe (violet); otherwise its kind. Savings and Joint accounts
// are plain bank accounts in the data, so they keep the bank icon (the mockup's coins and people icons are not derivable).
type TileKey = "bank" | "cash" | "investment" | "gold" | "globe" | "archive";
const TILE_TINTS: Record<TileKey, "blue" | "green" | "teal" | "neutral" | "violet"> = {
  bank: "blue",
  cash: "green",
  investment: "teal",
  gold: "neutral",
  globe: "violet",
  archive: "neutral",
};

function tileKeyFor(row: Pick<AccountRowModel, "kind" | "currencyCode" | "archived">): TileKey {
  if (row.archived) return "archive";
  if (row.currencyCode !== "JPY") return "globe";
  return row.kind;
}

// The list's dates: the mockup's year-less form ("As of Dec 20", "Value Dec 15"). The design system sets no year rule;
// the notes box uses the same year-less dates.
const AS_OF_DATE = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Tokyo", month: "short", day: "numeric" });
const VALUE_DATE = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric" });
// The price date on a gold row reads "Nov 12", as in the mockup.
const GOLD_PRICE_DATE = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

function ChevronRight() {
  return (
    <svg aria-hidden="true" className="account-row-chev" fill="none" focusable="false" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} viewBox="0 0 24 24">
      <path d="M9 6l6 6-6 6" />
    </svg>
  );
}

// Account icons by kind. Accounts have no icon of their own in the data, so the kind chooses it.
export function KindIcon({ row }: { row: Pick<AccountRowModel, "kind" | "currencyCode" | "archived"> }) {
  const key = tileKeyFor(row);
  const paths: Record<TileKey, ReactNode> = {
    bank: <><path d="M3 10l9-6 9 6" /><path d="M5 10v8M9.5 10v8M14.5 10v8M19 10v8M3 20h18" /></>,
    cash: <><rect height="11" rx="2" width="19" x="2.5" y="6.5" /><circle cx="12" cy="12" r="2.5" /></>,
    investment: <><path d="M3 17l6-6 4 4 8-8" /><path d="M15 7h6v6" /></>,
    gold: <><path d="M6 9l3-5h6l3 5-3 3H9z" /><path d="M3 15l3 5h12l3-5-3-3H6z" /></>,
    globe: <><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c2.5 2.7 3.5 5.7 3.5 9s-1 6.3-3.5 9c-2.5-2.7-3.5-5.7-3.5-9S9.5 5.7 12 3z" /></>,
    archive: <><rect height="5" rx="1" width="18" x="3" y="4" /><path d="M5 9v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9M10 13h4" /></>,
  };
  return (
    <span aria-hidden="true" className="account-tile" data-tint={TILE_TINTS[key]}>
      <svg className="size-5" fill="none" focusable="false" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} viewBox="0 0 24 24">
        {paths[key]}
      </svg>
    </span>
  );
}

function StaleValueChip() {
  return <span className="account-chip account-chip-stale">Stale value</span>;
}

// The balance column of one row: the main amount, then the lines beneath it (dates, conversion, state).
function RowBalance({ row }: { row: AccountRowModel }) {
  const currency = row.currencyCode;
  const lines: ReactNode[] = [];
  let main: ReactNode;

  if (row.isGold) {
    if (row.goldState === "unavailable") {
      main = <span className="account-balance-none">—</span>;
      lines.push(<span className="account-balance-line" key="state">Value unavailable</span>);
    } else if (row.goldState === "valued" && row.nativeAmount !== null) {
      main = <span className="account-balance-main"><Amount>{formatMoney(row.nativeAmount, currency)}</Amount></span>;
      if (row.valueDate !== null) lines.push(<span className="account-balance-line" key="price">Price {GOLD_PRICE_DATE.format(new Date(`${row.valueDate}T00:00:00Z`))}</span>);
      if (row.stale) lines.push(<StaleValueChip key="stale" />);
    } else {
      main = <span className="account-balance-none">{row.goldState === "no-price" ? "No price yet" : "No entries yet"}</span>;
    }
  } else if (row.kind === "investment") {
    if (row.conversion === "value-unavailable") {
      main = <span className="account-balance-none">—</span>;
      lines.push(<span className="account-balance-line" key="state">Value unavailable</span>);
    } else if (row.nativeAmount === null) {
      main = <span className="account-balance-none">No value yet</span>;
      if (row.ledgerBalance !== null) lines.push(<span className="account-balance-line" key="ledger">Ledger balance <Amount>{formatMoney(row.ledgerBalance, currency)}</Amount></span>);
    } else {
      main = <span className="account-balance-main"><Amount>{formatMoney(row.nativeAmount, currency)}</Amount></span>;
      if (row.valueDate !== null) lines.push(<span className="account-balance-line" key="value">Value {VALUE_DATE.format(new Date(`${row.valueDate}T00:00:00Z`))}</span>);
      if (row.stale) lines.push(<StaleValueChip key="stale" />);
    }
  } else if (row.nativeAmount === null) {
    main = <span className="account-balance-none">Not yet effective</span>;
    lines.push(<span className="account-balance-line" key="from">From {VALUE_DATE.format(new Date(`${row.openingAsOf}T00:00:00Z`))}</span>);
  } else {
    main = <span className="account-balance-main"><Amount>{formatMoney(row.nativeAmount, currency)}</Amount></span>;
    lines.push(<span className="account-balance-line" key="asof">As of {AS_OF_DATE.format(new Date(row.asOf))}</span>);
  }

  if (row.archived) lines.push(<span className="account-balance-line" key="readonly">Read-only</span>);
  if (row.excluded) lines.push(<span className="account-balance-line" key="excluded">Not in net worth</span>);
  // A foreign row converts to yen while it is in net worth: its yen value, or what keeps it out of the total.
  if (row.conversion === "converted" && row.jpyValue !== null && currency !== "JPY") {
    lines.push(<span className="account-balance-line" key="yen">≈ <Amount>{formatMoney(row.jpyValue, "JPY")}</Amount></span>);
    if (row.rateStale) lines.push(<span className="account-chip account-chip-stale" key="rate">Stale rate</span>);
  }
  if (row.conversion === "rate-missing") {
    lines.push(<span className="account-balance-line is-amber" key="rate-missing">Rate missing</span>);
    lines.push(<span className="account-balance-line is-amber" key="not-in-total">Not in total</span>);
  }

  return (
    <>
      {main}
      {lines.length > 0 && <span className="account-balance-lines">{lines}</span>}
    </>
  );
}

function AccountRow({ row, selected }: { row: AccountRowModel; selected: boolean }) {
  const meta = row.isGold
    ? (row.grams !== null ? `Gold · ${goldGramsLabel(row.grams)}` : "Gold")
    : `${KIND_LABELS[row.kind]} · ${row.currencyCode}`;
  const classes = ["account-workspace-row", selected ? "is-selected" : "", row.archived ? "is-archived" : "", row.excluded ? "is-excluded" : ""]
    .filter(Boolean)
    .join(" ");
  return (
    <li>
      <Link
        aria-current={selected ? "true" : undefined}
        className={classes}
        data-confirm-discard="true"
        data-master-item-id={row.id}
        href={accountsHref(row.id)}
        scroll={false}
      >
        <KindIcon row={row} />
        <span className="account-workspace-row-main">
          <span className="account-workspace-row-name">{row.name}</span>
          <span className="account-workspace-row-meta">{meta}{row.archived ? " · Archived" : ""}</span>
        </span>
        <span className="account-workspace-row-balance">
          <RowBalance row={row} />
        </span>
        <ChevronRight />
      </Link>
      {row.excluded && (
        <form action={includeAccountInNetWorthAction} className="account-row-foot" data-draft-guard="true" data-draft-submit="true">
          <input name="accountId" type="hidden" value={row.id} />
          <input name="returnScrollTop" type="hidden" value="0" />
          <button className="account-row-action" type="submit">Include in net worth</button>
        </form>
      )}
    </li>
  );
}

function AccountGroup({ group, selectedId }: { group: AccountGroupModel; selectedId: string | null }) {
  const headingId = `accounts-group-${group.key}`;
  const rateMissing = group.rows.filter((row) => row.conversion === "rate-missing" && row.nativeAmount !== null);
  const summed = group.key === "bank" || group.key === "investments";
  return (
    <section aria-labelledby={headingId} className="account-workspace-group">
      <div className="account-group-head">
        <h2 id={headingId}>{group.title}<span className="account-group-count">{group.count}</span></h2>
        <p className="account-group-total">
          {summed
            ? <strong>{group.subtotal === null ? "—" : <Amount>{formatMoney(group.subtotal, "JPY")}</Amount>}</strong>
            : <strong>Not in net worth</strong>}
          {rateMissing.length > 0 && (
            <span className="account-group-note is-amber">
              Excludes {rateMissing.map((row, index) => <span key={row.id}>{index > 0 && ", "}<Amount>{formatMoney(row.nativeAmount ?? "0", row.currencyCode)}</Amount></span>)} · rate missing
            </span>
          )}
          {group.noValueCount > 0 && <span className="account-group-note">{group.noValueCount} no value yet</span>}
        </p>
      </div>
      <ul className="account-group-list">
        {group.rows.map((row) => <AccountRow key={row.id} row={row} selected={row.id === selectedId} />)}
      </ul>
    </section>
  );
}

function ArchivedGroup({ group, selectedId }: { group: AccountGroupModel; selectedId: string | null }) {
  return (
    <details className="account-workspace-group archived-group" id="archived">
      <summary className="account-archived-summary">
        <span>Archived <span className="account-group-count">{group.count}</span></span>
        <span className="account-group-note">Not in net worth</span>
        <svg aria-hidden="true" className="account-row-chev account-archived-chev" fill="none" focusable="false" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} viewBox="0 0 24 24">
          <path d="M6 9l6 6 6-6" />
        </svg>
      </summary>
      <ul className="account-group-list">
        {group.rows.map((row) => <AccountRow key={row.id} row={row} selected={row.id === selectedId} />)}
      </ul>
    </details>
  );
}

// The Estimated net worth card at the top of the list: the total (or a dash), the ⚠ notes, the eye toggle, and the exclusions.
function NetWorthSummary({ model, empty }: { model: AccountsListModel; empty: boolean }) {
  const { netWorth } = model;
  const staleRates = [...new Map(model.groups.flatMap((group) => group.rows)
    .filter((row) => row.rateStale && row.rateEffectiveOn !== null)
    .map((row) => [row.currencyCode, row])).values()];
  return (
    <section aria-labelledby="accounts-net-worth-title" className="account-networth">
      <div className="account-networth-title-row">
        <h2 id="accounts-net-worth-title">Estimated net worth</h2>
        {/* The mockup's empty state has no notes button: there is nothing to note. */}
        {!empty && <NetWorthNotes notes={netWorth.notes} variant="accounts" />}
      </div>
      <div className="account-networth-amount">
        {netWorth.investmentsUnavailable ? (
          <p className="account-networth-value is-none"><span aria-hidden="true">—</span><span className="sr-only">Total unavailable</span></p>
        ) : netWorth.total === null ? (
          <p className="account-networth-value is-none"><span aria-hidden="true">—</span><span className="sr-only">No account counted in net worth</span></p>
        ) : (
          <p className="account-networth-value" data-testid="accounts-net-worth-total"><Amount>{formatMoney(netWorth.total, "JPY")}</Amount></p>
        )}
        <AmountVisibilityToggle />
      </div>
      {!empty && <p className="account-networth-count">{netWorth.countedCount} {netWorth.countedCount === 1 ? "account" : "accounts"} counted</p>}
      {netWorth.investmentsUnavailable && <p className="account-form-message" role="alert">Investment values are unavailable, so the total is not shown. Try reloading the Accounts page.</p>}
      {netWorth.exclusions.length > 0 && (
        <p className="account-networth-note is-amber">
          Excludes {netWorth.exclusions.map((exclusion, index) => <span key={exclusion.currencyCode}>{index > 0 && ", "}<Amount>{formatMoney(exclusion.nativeAmount, exclusion.currencyCode)}</Amount></span>)} · rate missing
        </p>
      )}
      {staleRates.map((row) => (
        <p className="account-networth-note is-amber" key={row.currencyCode}>
          {row.currencyCode} stale rate · {VALUE_DATE.format(new Date(`${row.rateEffectiveOn ?? ""}T00:00:00Z`))} (still used)
        </p>
      ))}
    </section>
  );
}

export function AccountsList({ accounts, model, selectedId, creating, notice }: {
  accounts: TrackedAccount[] | null;
  model: AccountsListModel | null;
  selectedId: string | null;
  creating: boolean;
  notice: AccountNotice;
}) {
  const inspectorOpen = Boolean(selectedId || creating);
  const groups = model?.groups ?? [];
  const active = groups.filter((group) => group.key !== "archived");
  const archived = groups.find((group) => group.key === "archived") ?? null;

  return (
    <div className="account-workspace-list">
      <header className="account-workspace-list-header">
        <div>
          <h1>Accounts</h1>
          <p>Native-currency balances</p>
        </div>
        <Link aria-label="Add account" className="page-add-button page-add-button--filled" data-confirm-discard="true" href={accountsHref(null, "create")} scroll={false}><Icon className="size-4" name="plus" /><span>Add account</span></Link>
      </header>
      {notice && !inspectorOpen && <p className={notice.endsWith("-failed") ? "tx-notice" : "cat-notice"} role="status">{NOTICE_TEXT[notice]}</p>}
      <div className="account-workspace-scroll" data-master-list-scroll tabIndex={inspectorOpen ? 0 : -1}>
        {accounts === null || model === null ? (
          <>
            {/* The mockup's unavailable state: the card reads Unavailable, with no notes box and no total. */}
            <section aria-labelledby="accounts-net-worth-title" className="account-networth">
              <div className="account-networth-title-row">
                <h2 id="accounts-net-worth-title">Estimated net worth</h2>
              </div>
              <p className="account-networth-value is-none">Unavailable</p>
              <p className="account-networth-count">Balances could not be loaded.</p>
            </section>
          <div className="account-workspace-state is-unavailable" role="alert">
            <span aria-hidden="true" className="account-workspace-state-mark">!</span>
            <h2>Accounts unavailable</h2>
            <p>Faylo could not load account balances. No account data was changed.</p>
            <Link data-confirm-discard="true" href="/accounts" scroll={false}>Try again</Link>
          </div>
          </>
        ) : accounts.length === 0 ? (
          <>
            <NetWorthSummary empty model={model} />
            <div className="account-workspace-state">
            <span aria-hidden="true" className="account-workspace-state-mark"><Icon className="size-5" name="accounts" /></span>
            <h2>No accounts yet</h2>
            <p>Add a bank, cash, or investment ledger account with its current native-currency opening balance.</p>
            <small>Opening balances are starting snapshots, not income or expenses. No historical activity is created.</small>
            </div>
          </>
        ) : (
          <>
            <NetWorthSummary empty={false} model={model} />
            <div className="account-workspace-groups">
              {active.map((group) => <AccountGroup group={group} key={group.key} selectedId={selectedId} />)}
              {archived && <ArchivedGroup group={archived} selectedId={selectedId} />}
            </div>
            <p className="account-workspace-footnote">Balances remain separate by currency. Investment values are typed in by hand, not live prices.</p>
          </>
        )}
      </div>
    </div>
  );
}
