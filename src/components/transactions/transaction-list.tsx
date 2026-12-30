"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { formatCount } from "@/lib/accounts/money";
import { mergeKeptRows, shownItems, type ShownItem } from "@/lib/transactions/kept-rows";
import { TransactionTile } from "@/components/transactions/transaction-tile";
import type { TransactionListRow } from "@/lib/transactions/list-rows";
import { showingLabel } from "@/lib/transactions/pager";
import { PagerPendingContext } from "./pager-link";

export type { TransactionListRow } from "@/lib/transactions/list-rows";

type Props = {
  rows: TransactionListRow[];
  // Server total for the current filters. Null when the history is unavailable.
  count: number | null;
  // Total for the period range alone, shown as "Showing N of M" when other filters narrow the list. Null otherwise.
  totalInRange: number | null;
  // "2 voided entries hidden" (#281), and the same list with them shown. Null when nothing is hidden.
  hiddenVoided: string | null;
  showVoidedHref: string;
  // The list's URL without row, notice or editing state. A different scope (filter, search or page) drops kept rows.
  scope: string;
  // The row the owner just resolved from a Missing JPY conversion list, from the redirect. Null otherwise.
  resolvedId: string | null;
  // The page shown. A change of page moves the view and focus to the top of the list (#161).
  page: number;
  // The rows this page shows, as "Showing 41–50 of 118 transactions". Null when the list has one page.
  showing: { first: number; last: number } | null;
  selectedId: string | null;
  // The page's totals, period picker, filters (with chips), alerts, empty state and pager, in that order.
  summary: ReactNode;
  picker: ReactNode;
  filters: ReactNode;
  alerts: ReactNode;
  emptyState: ReactNode;
  pagination: ReactNode;
};

type ListView = { scope: string; source: TransactionListRow[]; items: ShownItem<TransactionListRow>[] };

function dateGroups(items: ShownItem<TransactionListRow>[]): { date: string; label: string; items: ShownItem<TransactionListRow>[] }[] {
  const groups: { date: string; label: string; items: ShownItem<TransactionListRow>[] }[] = [];
  for (const item of items) {
    const current = groups.at(-1);
    if (current?.date === item.row.occurredOn) current.items.push(item);
    else groups.push({ date: item.row.occurredOn, label: item.row.dateLabel, items: [item] });
  }
  return groups;
}

// The list's URL without its page parameter, to tell a page change from a filter change.
function scopeWithoutPage(value: string): string {
  const url = new URL(value, "http://faylo.invalid");
  url.searchParams.delete("page");
  return `${url.pathname}${url.search}`;
}

// On a paged list the range and the total are the server's rows only, so they agree with the pager (#161). Kept rows
// count only where the list is one page, as #95 set.
function countText(serverCount: number, keptCount: number, narrowed: boolean, totalInRange: number | null, showing: { first: number; last: number } | null): string {
  if (showing !== null) return showingLabel(showing, serverCount, formatCount);
  const total = serverCount + keptCount;
  if (narrowed && totalInRange !== null) return `Showing ${formatCount(total)} of ${formatCount(totalInRange)} transactions`;
  return `${formatCount(total)} ${total === 1 ? "transaction" : "transactions"}`;
}

// Rows the owner resolved here stay in place, marked Resolved, until the list's scope changes or the page reloads.
// Nothing is stored: client state only, so a reload starts with no kept rows.
export function TransactionList({
  rows,
  count,
  totalInRange,
  hiddenVoided,
  showVoidedHref,
  scope,
  resolvedId,
  page,
  showing,
  selectedId,
  summary,
  picker,
  filters,
  alerts,
  emptyState,
  pagination,
}: Props) {
  const [stored, setStored] = useState<ListView>(() => ({ scope, source: rows, items: shownItems(rows) }));
  const cardRef = useRef<HTMLDivElement>(null);
  const [pagePending, setPagePending] = useState(false);
  const shown = useRef({ page, base: scopeWithoutPage(scope) });
  // Focus and scroll move only when the page itself changed (a pager link). A filter or search change that also drops
  // the page keeps focus where it was, e.g. on the Filters button after a chip is removed.
  useEffect(() => {
    const base = scopeWithoutPage(scope);
    const pageOnlyChange = shown.current.page !== page && shown.current.base === base;
    shown.current = { page, base };
    const card = cardRef.current;
    if (!pageOnlyChange || !card) return;
    card.scrollIntoView({ block: "start" });
    card.querySelector<HTMLElement>("a")?.focus({ preventScroll: true });
  }, [page, scope]);
  // Show leaves with its own line, so focus goes to Filters, as after removing a chip.
  const focusFiltersAfterShow = useRef(false);
  useEffect(() => {
    if (!focusFiltersAfterShow.current) return;
    focusFiltersAfterShow.current = false;
    document.getElementById("filter-btn")?.focus();
  }, [scope]);
  let view = stored;
  if (stored.scope !== scope || stored.source !== rows) {
    view = {
      scope,
      source: rows,
      items: stored.scope === scope ? mergeKeptRows(stored.items, rows, resolvedId) : shownItems(rows),
    };
    setStored(view);
  }

  const items = view.items;
  const keptItems = items.filter((item) => item.kept);
  const narrowed = totalInRange !== null;
  const announcement = keptItems.length > 0
    ? `${keptItems.at(-1)!.row.title} is marked Resolved. It stays in this list until you reload or change the filters or page.`
    : "";

  return (
    <div className="tx-page">
      {/* The title row (#209): the period control sits at the right, centred on the title, as on the Dashboard (#196). */}
      <div className="period-row flex flex-wrap items-center justify-between gap-3">
        <h1 className="tx-title">Transactions</h1>
        {picker}
      </div>
      {summary}
      <div className="tx-toolbar">
        {filters}
        {count !== null && count + keptItems.length > 0 && <p className="tx-count" data-count>{countText(count, keptItems.length, narrowed, totalInRange, showing)}</p>}
        {hiddenVoided !== null && (
          <p className="tx-hidden-voided">
            {hiddenVoided} <span aria-hidden="true">·</span>
            <Link data-confirm-discard="true" href={showVoidedHref} onNavigate={() => { focusFiltersAfterShow.current = true; }} scroll={false}>Show<span className="sr-only"> voided entries</span></Link>
          </p>
        )}
      </div>
      {alerts}
      <p aria-live="polite" className="sr-only transaction-kept-announcement">{announcement}</p>

      {items.length === 0 ? (
        // The empty state sits in the list card, at its natural height, as in the mockup.
        <div className="tx-list-card">{emptyState}</div>
      ) : (
        <>
          <div aria-busy={pagePending || undefined} aria-label="Transactions by date" className="tx-list-card" ref={cardRef} role="region">
            {dateGroups(items).map((group) => (
              <section aria-labelledby={`transaction-date-${group.date}`} className="tx-day" key={group.date}>
                <h2 id={`transaction-date-${group.date}`}>{group.label}</h2>
                <ul>
                  {group.items.map(({ row, kept }) => {
                    const selected = selectedId === row.id;
                    return (
                      <li key={row.id}>
                        <Link
                          aria-current={selected ? "true" : undefined}
                          className={`transaction-list-row tx-row${selected ? " is-selected" : ""}${row.voided ? " is-void" : ""}`}
                          data-confirm-discard="true"
                          data-master-item-id={row.id}
                          href={row.href}
                          scroll={false}
                        >
                          <TransactionTile tile={row.tile} />
                          <span className="tx-row-main">
                            <span className="transaction-row-title tx-row-title">{row.title}</span>{" "}
                            <span className={row.category ? "tx-row-sub has-category" : "tx-row-sub"}>
                              {row.category && <><span className="tx-sub-cat">{row.category}</span>{" "}<span aria-hidden="true" className="tx-sub-sep">· </span></>}
                              <span className="tx-sub-account">{row.account}</span>
                            </span>{" "}
                            {(kept || row.marker || row.upcoming) && (
                              <span className={row.upcoming ? "tx-row-meta has-tag" : "tx-row-meta"}>
                                {row.upcoming && <><span className="tx-upcoming-tag">Upcoming</span>{" "}</>}
                                {kept
                                  ? <>Posted · <span className="transaction-row-resolved tx-mint">Resolved</span></>
                                  : row.marker && <span className={row.marker.tone === "amber" ? "tx-amber" : undefined}>{row.marker.text}</span>}
                              </span>
                            )}
                          </span>{" "}
                          <span className={row.income ? "tx-amount is-income" : "tx-amount"}>
                            <span aria-label="Native transaction amount" className="tx-amount-primary">{row.primary}</span>{" "}
                            {row.secondary && <span className="tx-amount-secondary">{row.secondary}</span>}
                          </span>
                          <svg aria-hidden="true" className="tx-chevron" fill="none" viewBox="0 0 24 24"><path d="m9 6 6 6-6 6" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" /></svg>
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
          </div>
          <PagerPendingContext.Provider value={setPagePending}>{pagination}</PagerPendingContext.Provider>
        </>
      )}
    </div>
  );
}
