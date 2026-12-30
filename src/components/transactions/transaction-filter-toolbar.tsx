"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import {
  activeTransactionFilterChips,
  clearTransactionFilterChips,
  removeTransactionFilterChip,
} from "@/lib/transactions/filter-chips";
import { DEFAULT_STATUS_FILTER, isStatusFiltered } from "@/lib/transactions/status-filter";
import { transactionFilterHref } from "@/lib/transactions/workspace-url";
import { nextTrappedFocusIndex } from "@/lib/ui/focus-trap";
import { lockDocumentScroll, unlockDocumentScroll } from "@/components/ui/drawer";

// The same phone breakpoint as the period control: below it the popover is a bottom sheet and holds focus.
const PHONE_QUERY = "(max-width: 700px)";

function subscribePhone(onChange: () => void): () => void {
  const query = window.matchMedia(PHONE_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

function notPhone(): boolean {
  return false;
}

// The Filters button, its popover (a bottom sheet on phone) and the chips of applied filters (#131). The search text is
// not here: it is the shell's top-bar search, and chips, Apply and Clear keep the applied search.
export type TransactionToolbarFilters = {
  search: string;
  kind: string;
  status: string;
  occurredFrom: string;
  occurredThrough: string;
  categoryId: string;
  accountId: string;
  missingJpyConversion: boolean;
};

export type TransactionFilterOption = { id: string; label: string };

// A native select restyled for the popover: its chevron is drawn by the shared select rule, and the control has the same 44px height as the fields.
// wide spans the popover's two columns; help is the line under the select (#201).
function FilterSelect({ id, label, name, defaultValue, children, wide = false, help }: { id: string; label: string; name: string; defaultValue: string; children: ReactNode; wide?: boolean; help?: string }) {
  return (
    <div className={wide ? "tx-field tx-field-wide" : "tx-field"}>
      <label htmlFor={id}>{label}</label>
      <span className="tx-select">
        <select aria-describedby={help ? `${id}-help` : undefined} defaultValue={defaultValue} id={id} name={name}>{children}</select>
      </span>
      {help && <p className="tx-field-help" id={`${id}-help`}>{help}</p>}
    </div>
  );
}

// A plain GET form for one chip or for Clear all. Its hidden fields are the query of the target URL, so the browser can send it
// before React is attached. The chip or Clear all button submits it through its form attribute, and it is hidden so it adds no
// space to the page. Its draft-guard attributes match the main filter form, which the guards already ignore.
function ChipForm({ id, target, draft, onSubmit }: {
  id: string;
  target: string;
  draft: string | undefined;
  onSubmit: (event: FormEvent<HTMLFormElement>, target: string) => void;
}) {
  return (
    <form action="/transactions" data-draft-guard="true" data-draft-ignore="true" data-preserve-draft={draft} hidden id={id} method="get" onSubmit={(event) => onSubmit(event, target)}>
      {Array.from(new URL(target, "http://localhost").searchParams, ([name, value]) => (
        <input key={name} name={name} type="hidden" value={value} />
      ))}
    </form>
  );
}

export function TransactionFilterToolbar({
  filters,
  createMode,
  categoryOptions,
  accountOptions,
  chipNames,
  period,
  nestedCategories,
}: {
  filters: TransactionToolbarFilters;
  createMode: string | null;
  // The chosen period (YYYY-MM), kept in every URL this toolbar builds: it is the control's, not a filter (#196).
  period: string | null;
  categoryOptions: readonly TransactionFilterOption[];
  accountOptions: readonly TransactionFilterOption[];
  // Whether any category has a parent (#201): the Category and Account filters then take the full width, and Category explains a parent.
  nestedCategories: boolean;
  chipNames: { category?: string | null; account?: string | null };
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const phone = useSyncExternalStore(subscribePhone, () => window.matchMedia(PHONE_QUERY).matches, notPhone);
  const filtersButtonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const restoreFiltersFocusRef = useRef(false);
  const chips = activeTransactionFilterChips(filters, chipNames);
  const hasFilters = Boolean(filters.search) || chips.length > 0;
  // Changes only when an applied chip filter changes, so focus returns to Filters after a chip is removed.
  const appliedChipFilters = `${filters.occurredFrom}|${filters.occurredThrough}|${filters.kind}|${filters.status}|${filters.categoryId}|${filters.accountId}|${filters.missingJpyConversion}`;

  useEffect(() => {
    if (restoreFiltersFocusRef.current) {
      restoreFiltersFocusRef.current = false;
      filtersButtonRef.current?.focus();
    }
  }, [appliedChipFilters]);

  // Opening moves focus into the panel, on every width.
  useEffect(() => {
    if (open) document.getElementById("transaction-kind-filter")?.focus();
  }, [open]);

  // On a phone the sheet is modal: the page does not scroll behind it (the same lock as the drawers).
  useEffect(() => {
    if (!open || !phone) return;
    lockDocumentScroll();
    return unlockDocumentScroll;
  }, [open, phone]);

  // Every way out of the panel (Escape, Close, the scrim, Apply, Clear) returns focus to the Filters button.
  function closePanel() {
    setOpen(false);
    filtersButtonRef.current?.focus();
  }

  // On a phone the sheet is modal: Tab and Shift+Tab stay inside it.
  function onPanelKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "Tab" || !phone || !panelRef.current) return;
    const controls = Array.from(panelRef.current.querySelectorAll<HTMLElement>("select, input, button")).filter(
      (element) => !(element as HTMLButtonElement | HTMLInputElement | HTMLSelectElement).disabled,
    );
    const target = nextTrappedFocusIndex(controls.length, controls.indexOf(document.activeElement as HTMLElement), event.shiftKey);
    if (target === null) return;
    event.preventDefault();
    controls[target].focus();
  }

  function withPeriod(href: string): string {
    if (period === null) return href;
    const url = new URL(href, "http://localhost");
    url.searchParams.set("period", period);
    return `${url.pathname}${url.search}`;
  }

  // The URL one chip or Clear all leads to. The chip forms below carry the same query as hidden fields.
  function chipTarget(next: TransactionToolbarFilters): string {
    return withPeriod(transactionFilterHref(next, { create: createMode ?? undefined }));
  }

  // Once React is attached, a chip or Clear all moves to its target without a full page load, as before.
  function submitChipForm(event: FormEvent<HTMLFormElement>, target: string) {
    if (event.defaultPrevented) return;
    event.preventDefault();
    // Chips and Clear all act on the applied values only; unapplied popover edits are ignored.
    restoreFiltersFocusRef.current = true;
    router.push(target, { scroll: false });
    setOpen(false);
  }

  function submitFilters(event: FormEvent<HTMLFormElement>) {
    if (event.defaultPrevented) return;
    event.preventDefault();
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    const values = submitter ? new FormData(event.currentTarget, submitter) : new FormData(event.currentTarget);
    const next = new URLSearchParams();
    const clear = values.get("clear") === "1";
    // The applied search text is kept: it is changed only from the top-bar search.
    const search = filters.search;
    const kind = clear ? "all" : String(values.get("kind") ?? "all");
    const status = clear ? DEFAULT_STATUS_FILTER : String(values.get("status") ?? DEFAULT_STATUS_FILTER);
    const occurredFrom = clear ? "" : String(values.get("from") ?? "");
    const occurredThrough = clear ? "" : String(values.get("to") ?? "");
    // The "All categories" and "All accounts" options have an empty value.
    const categoryId = clear ? "" : String(values.get("category") ?? "");
    const accountId = clear ? "" : String(values.get("account") ?? "");
    const missingJpyConversion = !clear && values.get("missingJpy") === "1";
    if (search) next.set("q", search);
    if (kind !== "all") next.set("kind", kind);
    if (isStatusFiltered(status)) next.set("status", status);
    if (categoryId) next.set("category", categoryId);
    if (accountId) next.set("account", accountId);
    if (occurredFrom) next.set("from", occurredFrom);
    if (occurredThrough) next.set("to", occurredThrough);
    if (missingJpyConversion) next.set("missingJpy", "1");
    // Without custom dates the chosen period stays; custom dates replace it, as the list has always done.
    if (!clear && period !== null && !occurredFrom && !occurredThrough) next.set("period", period);
    if (createMode) next.set("create", createMode);
    router.push(`/transactions${next.size ? `?${next.toString()}` : ""}`, { scroll: false });
    // The form remounts only when a filter changed; the effect above then focuses the new Filters button. Same order as appliedChipFilters.
    restoreFiltersFocusRef.current = `${occurredFrom}|${occurredThrough}|${kind}|${status}|${categoryId}|${accountId}|${missingJpyConversion}` !== appliedChipFilters;
    closePanel();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape") closePanel();
  }

  return (
    <>
      <form
        className="tx-filter-form"
        data-draft-guard="true"
        data-draft-ignore="true"
        data-preserve-draft={createMode ? "true" : undefined}
        key={`${filters.search}|${filters.kind}|${filters.status}|${filters.occurredFrom}|${filters.occurredThrough}|${filters.categoryId}|${filters.accountId}|${filters.missingJpyConversion}`}
        onSubmit={submitFilters}
      >
        <div className="tx-filter-anchor" onKeyDown={handleKeyDown}>
          <button
            aria-controls="transaction-filter-pop"
            aria-expanded={open}
            aria-haspopup="dialog"
            className={open ? "tx-filter-button is-open" : "tx-filter-button"}
            data-master-list-focus
            id="filter-btn"
            onClick={() => setOpen(!open)}
            ref={filtersButtonRef}
            type="button"
          >
            <svg aria-hidden="true" className="tx-filter-icon" fill="none" viewBox="0 0 24 24">
              <path d="M4 6h16M7 12h10m-7 6h4" stroke="currentColor" strokeLinecap="round" strokeWidth="1.8" />
            </svg>
            Filters
            {chips.length > 0 && <span className="tx-filter-count" id="filter-count">{chips.length}</span>}
          </button>
          <div aria-label="Filter transactions" aria-modal={phone ? "true" : undefined} className="tx-filter-pop" hidden={!open} id="transaction-filter-pop" onKeyDown={onPanelKeyDown} ref={panelRef} role="dialog">
            {/* The fields mount only while the popover is open, so each opening starts from the applied values, and a closed popover
                adds no controls to the page (the same labels appear in the transaction drawer). */}
            {open && (
              <>
              <div aria-hidden="true" className="tx-filter-grip" />
              <div className="tx-filter-head">
                <p className="tx-filter-title">Filter transactions</p>
                <button aria-label="Close filters" className="tx-filter-close" onClick={closePanel} type="button">
                  <svg aria-hidden="true" className="tx-filter-icon" fill="none" viewBox="0 0 24 24">
                    <path d="m6 6 12 12M18 6 6 18" stroke="currentColor" strokeLinecap="round" strokeWidth="1.8" />
                  </svg>
                </button>
              </div>
              <div className="tx-filter-fields">
                <FilterSelect defaultValue={filters.kind} id="transaction-kind-filter" label="Type" name="kind">
                  <option value="all">All types</option>
                  <option value="expense">Expenses</option>
                  <option value="income">Income</option>
                  <option value="transfer">Transfers</option>
                  <option value="balance_adjustment">Balance adjustments</option>
                  <option value="card_settlement">Card settlements</option>
                </FilterSelect>
                <FilterSelect defaultValue={filters.status} id="transaction-status-filter" label="Status" name="status">
                  <option value="all">All statuses</option>
                  <option value="posted">Posted</option>
                  <option value="voided">Voided</option>
                </FilterSelect>
                <FilterSelect defaultValue={filters.categoryId} help={nestedCategories ? "Choosing a category includes all of its subcategories." : undefined} id="transaction-category-filter" label="Category" name="category" wide={nestedCategories}>
                  <option value="">All categories</option>
                  {categoryOptions.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
                </FilterSelect>
                <FilterSelect defaultValue={filters.accountId} id="transaction-account-filter" label="Account" name="account" wide={nestedCategories}>
                  <option value="">All accounts</option>
                  {accountOptions.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
                </FilterSelect>
                <div className="tx-field">
                  <label htmlFor="transaction-from">From</label>
                  <input className="tx-input" defaultValue={filters.occurredFrom} id="transaction-from" name="from" type="date" />
                </div>
                <div className="tx-field">
                  <label htmlFor="transaction-to">Through</label>
                  <input className="tx-input" defaultValue={filters.occurredThrough} id="transaction-to" name="to" type="date" />
                </div>
                <label className="tx-switch-row">
                  <span>Missing JPY conversion</span>
                  <span className="tx-switch">
                    <input className="tx-switch-input" defaultChecked={filters.missingJpyConversion} name="missingJpy" role="switch" type="checkbox" value="1" />
                    <span aria-hidden="true" className="tx-switch-track" />
                  </span>
                </label>
              </div>
              <div className="tx-filter-actions">
                <button className="tx-button tx-button-secondary" disabled={!hasFilters} name="clear" type="submit" value="1">Clear</button>
                <button className="tx-button tx-button-primary" type="submit">Apply filters</button>
              </div>
              </>
            )}
          </div>
        </div>
        {chips.length > 0 && (
          <div aria-label="Active transaction filters" className="tx-chips" role="group">
            {chips.map((chip) => (
              <button
                aria-label={`Remove ${chip.label} filter`}
                className="tx-chip"
                form={`tx-chip-form-${chip.key}`}
                key={chip.key}
                type="submit"
              >
                <span className="tx-chip-visual">
                  {chip.label}
                  <svg aria-hidden="true" className="tx-chip-icon" fill="none" viewBox="0 0 24 24">
                    <path d="m7 7 10 10M17 7 7 17" stroke="currentColor" strokeLinecap="round" strokeWidth="2" />
                  </svg>
                </span>
              </button>
            ))}
            <button className="tx-chip-clear" form="tx-chip-form-clear" type="submit">Clear all</button>
          </div>
        )}
      </form>
      {chips.map((chip) => (
        <ChipForm draft={createMode ? "true" : undefined} id={`tx-chip-form-${chip.key}`} key={chip.key} onSubmit={submitChipForm} target={chipTarget(removeTransactionFilterChip(filters, chip.key))} />
      ))}
      {chips.length > 0 && (
        <ChipForm draft={createMode ? "true" : undefined} id="tx-chip-form-clear" onSubmit={submitChipForm} target={chipTarget(clearTransactionFilterChips(filters))} />
      )}
      <div aria-hidden="true" className="tx-filter-scrim" hidden={!open} onClick={closePanel} />
    </>
  );
}
