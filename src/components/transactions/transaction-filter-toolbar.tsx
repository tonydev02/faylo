"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent, type KeyboardEvent } from "react";

export type TransactionToolbarFilters = {
  search: string;
  kind: string;
  status: string;
  occurredFrom: string;
  occurredThrough: string;
};

export function TransactionFilterToolbar({
  filters,
  createMode,
}: {
  filters: TransactionToolbarFilters;
  createMode: string | null;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const popoverRef = useRef<HTMLDivElement>(null);
  const hasFilters = Boolean(filters.search || filters.kind !== "all" || filters.status !== "all" || filters.occurredFrom || filters.occurredThrough);
  const filterCount = [filters.kind !== "all", filters.status !== "all", Boolean(filters.occurredFrom || filters.occurredThrough)].filter(Boolean).length;


  function submitFilters(event: FormEvent<HTMLFormElement>) {
    if (event.defaultPrevented) return;
    event.preventDefault();
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    const values = submitter ? new FormData(event.currentTarget, submitter) : new FormData(event.currentTarget);
    const next = new URLSearchParams();
    const clear = values.get("clear") === "1";
    const search = clear ? "" : String(values.get("q") ?? "").trim();
    const kind = clear ? "all" : String(values.get("kind") ?? "all");
    const status = clear ? "all" : String(values.get("status") ?? "all");
    const occurredFrom = clear ? "" : String(values.get("from") ?? "");
    const occurredThrough = clear ? "" : String(values.get("to") ?? "");
    if (search) next.set("q", search);
    if (kind !== "all") next.set("kind", kind);
    if (status !== "all") next.set("status", status);
    if (occurredFrom) next.set("from", occurredFrom);
    if (occurredThrough) next.set("to", occurredThrough);
    if (createMode) next.set("create", createMode);
    router.push(`/transactions${next.size ? `?${next.toString()}` : ""}`, { scroll: false });
    setOpen(false);
  }


  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") setOpen(false);
  }

  return (
    <div className="transaction-toolbar" onKeyDown={handleKeyDown}>
      <form data-draft-guard="true" data-draft-ignore="true" data-preserve-draft={createMode ? "true" : undefined} key={`${filters.search}|${filters.kind}|${filters.status}|${filters.occurredFrom}|${filters.occurredThrough}`} onSubmit={submitFilters}>
        <label className="sr-only" htmlFor="transaction-search">Search</label>
        <div className="transaction-search-field">
          <svg aria-hidden="true" className="size-4 shrink-0 text-muted" fill="none" viewBox="0 0 24 24">
            <circle cx="10.8" cy="10.8" r="6.8" stroke="currentColor" strokeWidth="1.7" />
            <path d="m16 16 4 4" stroke="currentColor" strokeLinecap="round" strokeWidth="1.7" />
          </svg>
          <input autoComplete="off" data-master-list-focus id="transaction-search" defaultValue={filters.search} maxLength={120} name="q" placeholder="Search transactions" type="search" />
          {filters.search && <span className="transaction-search-hint">Enter</span>}
        </div>
        <button
          aria-expanded={open}
          aria-haspopup="dialog"
          className={open || hasFilters ? "transaction-filter-button is-active" : "transaction-filter-button"}
          onClick={() => setOpen(!open)}
          type="button"
        >
          <svg aria-hidden="true" className="size-4" fill="none" viewBox="0 0 24 24">
            <path d="M4 6h16M7 12h10m-7 6h4" stroke="currentColor" strokeLinecap="round" strokeWidth="1.7" />
          </svg>
          Filters{filterCount > 0 && <span className="transaction-filter-count">{filterCount}</span>}
        </button>
        <div aria-label="Transaction filters" className="transaction-filter-popover" hidden={!open} ref={popoverRef} role="dialog">
            <div className="transaction-filter-popover-head">
              <p className="text-[13px] font-semibold text-ink">Filter transactions</p>
              <button aria-label="Close filters" className="transaction-filter-close" onClick={() => setOpen(false)} type="button">×</button>
            </div>
            <div className="transaction-filter-fields">
              <div>
                <label htmlFor="transaction-kind-filter">Type</label>
                <select defaultValue={filters.kind} id="transaction-kind-filter" name="kind">
                  <option value="all">All types</option>
                  <option value="expense">Expenses</option>
                  <option value="income">Income</option>
                  <option value="transfer">Transfers</option>
                  <option value="balance_adjustment">Balance adjustments</option>
                  <option value="card_settlement">Card settlements</option>
                </select>
              </div>
              <div>
                <label htmlFor="transaction-status-filter">Status</label>
                <select defaultValue={filters.status} id="transaction-status-filter" name="status">
                  <option value="all">All statuses</option>
                  <option value="posted">Posted</option>
                  <option value="voided">Voided</option>
                </select>
              </div>
              <div>
                <label htmlFor="transaction-from">From</label>
                <input defaultValue={filters.occurredFrom} id="transaction-from" name="from" type="date" />
              </div>
              <div>
                <label htmlFor="transaction-to">Through</label>
                <input defaultValue={filters.occurredThrough} id="transaction-to" name="to" type="date" />
              </div>
            </div>
            <div className="transaction-filter-actions">
              <button className="transaction-filter-apply" type="submit">Apply filters</button>
              <button className="transaction-filter-clear" disabled={!hasFilters} name="clear" type="submit" value="1">Clear</button>
            </div>
          </div>
      </form>
    </div>
  );
}
