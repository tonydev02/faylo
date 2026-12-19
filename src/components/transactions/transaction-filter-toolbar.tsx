"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import {
  activeTransactionFilterChips,
  clearTransactionFilterChips,
  removeTransactionFilterChip,
  type TransactionFilterChipKey,
} from "@/lib/transactions/filter-chips";
import { transactionFilterHref } from "@/lib/transactions/workspace-url";

export type TransactionToolbarFilters = {
  search: string;
  kind: string;
  status: string;
  occurredFrom: string;
  occurredThrough: string;
  missingJpyConversion: boolean;
};

const CHIP_KEYS: readonly TransactionFilterChipKey[] = ["occurredRange", "kind", "status", "missingJpyConversion"];

function isChipKey(value: unknown): value is TransactionFilterChipKey {
  return typeof value === "string" && (CHIP_KEYS as readonly string[]).includes(value);
}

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
  const filtersButtonRef = useRef<HTMLButtonElement>(null);
  const restoreFiltersFocusRef = useRef(false);
  const chips = activeTransactionFilterChips(filters);
  const hasFilters = Boolean(filters.search) || chips.length > 0;
  // Changes only when an applied chip filter changes, so focus returns to Filters after a chip is removed.
  const appliedChipFilters = `${filters.occurredFrom}|${filters.occurredThrough}|${filters.kind}|${filters.status}|${filters.missingJpyConversion}`;

  useEffect(() => {
    if (restoreFiltersFocusRef.current) {
      restoreFiltersFocusRef.current = false;
      filtersButtonRef.current?.focus();
    }
  }, [appliedChipFilters]);

  function navigateWithFilters(next: TransactionToolbarFilters) {
    router.push(transactionFilterHref(next, { create: createMode ?? undefined }), { scroll: false });
  }

  function submitFilters(event: FormEvent<HTMLFormElement>) {
    if (event.defaultPrevented) return;
    event.preventDefault();
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    const values = submitter ? new FormData(event.currentTarget, submitter) : new FormData(event.currentTarget);
    const removedChip = values.get("removeFilter");
    if (isChipKey(removedChip) || values.get("clearFilters") === "1") {
      // Chips and Clear all act on the applied values only; unapplied popover edits are ignored.
      restoreFiltersFocusRef.current = true;
      navigateWithFilters(
        isChipKey(removedChip) ? removeTransactionFilterChip(filters, removedChip) : clearTransactionFilterChips(filters),
      );
      setOpen(false);
      return;
    }
    const next = new URLSearchParams();
    const clear = values.get("clear") === "1";
    const search = clear ? "" : String(values.get("q") ?? "").trim();
    const kind = clear ? "all" : String(values.get("kind") ?? "all");
    const status = clear ? "all" : String(values.get("status") ?? "all");
    const occurredFrom = clear ? "" : String(values.get("from") ?? "");
    const occurredThrough = clear ? "" : String(values.get("to") ?? "");
    const missingJpyConversion = !clear && values.get("missingJpy") === "1";
    if (search) next.set("q", search);
    if (kind !== "all") next.set("kind", kind);
    if (status !== "all") next.set("status", status);
    if (occurredFrom) next.set("from", occurredFrom);
    if (occurredThrough) next.set("to", occurredThrough);
    if (missingJpyConversion) next.set("missingJpy", "1");
    if (createMode) next.set("create", createMode);
    router.push(`/transactions${next.size ? `?${next.toString()}` : ""}`, { scroll: false });
    setOpen(false);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") setOpen(false);
  }

  return (
    <div className="transaction-toolbar" onKeyDown={handleKeyDown}>
      <form data-draft-guard="true" data-draft-ignore="true" data-preserve-draft={createMode ? "true" : undefined} key={`${filters.search}|${filters.kind}|${filters.status}|${filters.occurredFrom}|${filters.occurredThrough}|${filters.missingJpyConversion}`} onSubmit={submitFilters}>
        {/* The first submit button is the implicit default for Enter in the search field. Keep it a plain Apply, since the sheet shows Clear first. */}
        <button aria-hidden="true" hidden tabIndex={-1} type="submit" />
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
          ref={filtersButtonRef}
          type="button"
        >
          <svg aria-hidden="true" className="size-4" fill="none" viewBox="0 0 24 24">
            <path d="M4 6h16M7 12h10m-7 6h4" stroke="currentColor" strokeLinecap="round" strokeWidth="1.7" />
          </svg>
          Filters{chips.length > 0 && <span className="transaction-filter-count">{chips.length}</span>}
        </button>
        <div aria-label="Transaction filters" className="transaction-filter-popover" hidden={!open} ref={popoverRef} role="dialog">
          <div aria-hidden="true" className="transaction-filter-grip" />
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
            <label className="transaction-switch-row">
              <span>Missing JPY conversion</span>
              <span className="transaction-switch">
                <input className="transaction-switch-input" defaultChecked={filters.missingJpyConversion} name="missingJpy" role="switch" type="checkbox" value="1" />
                <span aria-hidden="true" className="transaction-switch-track" />
              </span>
            </label>
          </div>
          <div className="transaction-filter-actions">
            <button className="transaction-filter-clear" disabled={!hasFilters} name="clear" type="submit" value="1">Clear</button>
            <button className="transaction-filter-apply" type="submit">Apply filters</button>
          </div>
        </div>
        {chips.length > 0 && (
          <div aria-label="Active transaction filters" className="transaction-active-filters" role="group">
            {chips.map((chip) => (
              <button
                aria-label={`Remove ${chip.label} filter`}
                className="transaction-filter-chip"
                key={chip.key}
                name="removeFilter"
                type="submit"
                value={chip.key}
              >
                <span className="transaction-filter-chip-visual">
                  {chip.label}
                  <svg aria-hidden="true" className="transaction-filter-chip-icon" fill="none" viewBox="0 0 24 24">
                    <path d="m7 7 10 10M17 7 7 17" stroke="currentColor" strokeLinecap="round" strokeWidth="2" />
                  </svg>
                </span>
              </button>
            ))}
            <button className="transaction-filter-clear-all" name="clearFilters" type="submit" value="1">Clear all</button>
          </div>
        )}
      </form>
      <div aria-hidden="true" className="transaction-filter-scrim" hidden={!open} onClick={() => setOpen(false)} />
    </div>
  );
}
