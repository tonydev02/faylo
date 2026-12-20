"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { Icon } from "@/components/shell/icons";
import { mergeKeptRows, shownItems, type ShownItem } from "@/lib/transactions/kept-rows";

// One row as the server describes it. The list needs no full transaction record.
export type TransactionListRow = {
  id: string;
  href: string;
  dateLabel: string;
  occurredOn: string;
  title: string;
  subtitle: string;
  statusLabel: string;
  // The reporting conversion line. Null when the row has none. Replaced by "Resolved" once kept.
  reportingText: string | null;
  amountLines: string[];
  income: boolean;
};

type Props = {
  rows: TransactionListRow[];
  // Server total for the current filters. Null when the history is unavailable.
  count: number | null;
  pageNumber: number | null;
  // The list's URL without row, notice or editing state. A different scope (filter, search or page) drops kept rows.
  scope: string;
  // The row the owner just resolved from a Missing JPY conversion list, from the redirect. Null otherwise.
  resolvedId: string | null;
  selectedId: string | null;
  toolbar: ReactNode;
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

// Rows the owner resolved here stay in place, marked Resolved, until the list's scope changes or the page reloads.
// Nothing is stored: client state only, so a reload starts with no kept rows.
export function TransactionList({
  rows,
  count,
  pageNumber,
  scope,
  resolvedId,
  selectedId,
  toolbar,
  alerts,
  emptyState,
  pagination,
}: Props) {
  const [stored, setStored] = useState<ListView>(() => ({ scope, source: rows, items: shownItems(rows) }));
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
  const total = count === null ? null : count + keptItems.length;
  const announcement = keptItems.length > 0
    ? `${keptItems.at(-1)!.row.title} is marked Resolved. It stays in this list until you reload or change the filters or page.`
    : "";

  return (
    <div className="transaction-list-pane">
      <header className="transaction-list-header">
        <div className="transaction-list-title-row">
          <div>
            <h1>Transactions</h1>
            <p>{total === null ? "Activity" : `${total.toLocaleString()} ${total === 1 ? "transaction" : "transactions"}`}</p>
          </div>
          {pageNumber !== null && <span className="transaction-page-indicator">Page {pageNumber}</span>}
        </div>
        {toolbar}
      </header>

      {alerts}
      <p aria-live="polite" className="sr-only transaction-kept-announcement">{announcement}</p>

      {items.length === 0 ? emptyState : (
        <>
          <div aria-label="Transactions by date" className="transaction-list-scroll" data-master-list-scroll>
            {dateGroups(items).map((group) => (
              <section aria-labelledby={`transaction-date-${group.date}`} className="transaction-date-group" key={group.date}>
                <h2 id={`transaction-date-${group.date}`}>{group.label}<span>{group.items.length}</span></h2>
                <ul>
                  {group.items.map(({ row, kept }) => {
                    const selected = selectedId === row.id;
                    return (
                      <li key={row.id}>
                        <Link
                          aria-current={selected ? "true" : undefined}
                          className={`transaction-list-row${selected ? " is-selected" : ""}`}
                          data-confirm-discard="true"
                          data-master-item-id={row.id}
                          href={row.href}
                          scroll={false}
                        >
                          <span aria-hidden="true" className={row.income ? "transaction-row-icon is-income" : "transaction-row-icon"}>
                            <Icon className="size-[17px]" name={row.income ? "arrow" : "activity"} />
                          </span>
                          <span className="transaction-row-main">
                            <span className="transaction-row-title">{row.title}</span>
                            <span className="transaction-row-subtitle">{row.subtitle}</span>
                            <span className="transaction-row-meta">
                              <span>{row.statusLabel}</span>
                              {kept
                                ? <><span aria-hidden="true"> · </span><span className="transaction-row-resolved">Resolved</span></>
                                : row.reportingText && <span>{row.reportingText}</span>}
                            </span>
                          </span>
                          {row.amountLines.length > 0 && <span aria-label="Native transaction amount" className={row.income ? "transaction-row-amount is-income" : "transaction-row-amount"}>{row.amountLines.map((line) => <span key={line}>{line}</span>)}</span>}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
          </div>
          {pagination}
        </>
      )}
    </div>
  );
}
