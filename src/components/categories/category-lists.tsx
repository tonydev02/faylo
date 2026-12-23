"use client";

import Link from "next/link";
import { useState } from "react";
import { Disclosure } from "@/components/ui/disclosure";
import type { UsageBand } from "@/lib/categories/usage";

// One category row as the server describes it (#128). Every amount, percentage and note is computed on the server
// from the same reads as before; this component only filters and lays them out.
export type CategoryRowView = {
  id: string;
  name: string;
  parentName: string | null;
  kind: "expense" | "income";
  archived: boolean;
  selected: boolean;
  href: string;
  spentText: string | null;
  spentNote: string | null;
  budgetText: string | null;
  usage: { band: UsageBand; fillHundredths: number; percentLabel: string | null; valueText: string } | null;
  note: string | null;
};

export type CategoryListsProps = {
  expense: CategoryRowView[];
  income: CategoryRowView[];
  archived: CategoryRowView[];
  incomeTotal: { label: string; value: string; note: string | null } | null;
  expenseUnavailable: boolean;
};

const BAND_LABEL: Record<UsageBand, string> = {
  none: "No budget",
  zero: "Zero budget",
  green: "Under 80%",
  amber: "80% to 100%",
  red: "Over 100%",
};

function matches(row: CategoryRowView, query: string): boolean {
  if (!query) return true;
  return `${row.name} ${row.parentName ?? ""}`.toLowerCase().includes(query);
}

function TagIcon() {
  return (
    <svg aria-hidden="true" className="cat-tile-icon" fill="none" focusable="false" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" viewBox="0 0 24 24">
      <path d="M3 12V4h8l10 10-8 8z" />
      <circle cx="7.5" cy="8.5" r="1.2" />
    </svg>
  );
}

function CategoryRowItem({ row }: { row: CategoryRowView }) {
  const context = row.archived ? "Archived" : row.kind === "income" ? "Income" : "Expense";
  return (
    <li>
      <Link
        aria-current={row.selected ? "true" : undefined}
        className={`cat-row${row.selected ? " is-selected" : ""}${row.archived ? " is-archived" : ""}`}
        data-confirm-discard="true"
        data-master-item-id={row.id}
        href={row.href}
        scroll={false}
      >
        <span aria-hidden="true" className="cat-tile" data-kind={row.kind}><TagIcon /></span>
        <span className="cat-row-main">
          <span className="cat-row-name">{row.name}</span>
          <span className="cat-row-context">{row.parentName ? `${row.parentName} · ` : ""}{context}</span>
        </span>
        {row.kind === "expense" && (
          <>
            <span className="cat-row-spent">
              <span className="cat-row-amount">{row.spentText ?? "—"}</span>
              {row.spentNote && <span className="cat-row-sub">{row.spentNote}</span>}
            </span>
            <span className="cat-row-budget">{row.budgetText ?? "—"}</span>
            <span className="cat-row-usage">
              {row.usage && (
                <span className="cat-usage-line">
                  <span
                    aria-label={`${row.name} usage: ${BAND_LABEL[row.usage.band]}`}
                    aria-valuetext={row.usage.valueText}
                    aria-valuemax={100}
                    aria-valuemin={0}
                    aria-valuenow={Math.min(100, Math.floor(row.usage.fillHundredths / 100))}
                    className="cat-bar"
                    data-band={row.usage.band}
                    role="progressbar"
                  >
                    <span style={{ width: `${row.usage.fillHundredths / 100}%` }} />
                  </span>
                  {row.usage.percentLabel && <span className="cat-percent" data-band={row.usage.band}>{row.usage.percentLabel}%</span>}
                </span>
              )}
              {row.note && <span className="cat-row-note" data-band={row.usage?.band}>{row.note}</span>}
            </span>
          </>
        )}
        {row.kind === "income" && <span className="cat-row-spent cat-row-income-note">Not budgeted</span>}
        <svg aria-hidden="true" className="cat-row-chevron" fill="none" focusable="false" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" viewBox="0 0 24 24">
          <path d="m9 6 6 6-6 6" />
        </svg>
      </Link>
    </li>
  );
}

export function CategoryLists({ expense, income, archived, incomeTotal, expenseUnavailable }: CategoryListsProps) {
  const [search, setSearch] = useState("");
  const query = search.trim().toLowerCase();
  const shownExpense = expense.filter((row) => matches(row, query));
  const shownIncome = income.filter((row) => matches(row, query));
  const shownArchived = archived.filter((row) => matches(row, query));
  const activeCount = expense.length + income.length;
  const shownActiveCount = shownExpense.length + shownIncome.length;
  const noActiveMatch = query !== "" && shownActiveCount === 0;

  return (
    <div className="cat-lists">
      <div className="cat-toolbar">
        <label className="cat-search">
          <span className="sr-only">Search categories</span>
          <svg aria-hidden="true" className="cat-search-icon" fill="none" focusable="false" stroke="currentColor" strokeLinecap="round" strokeWidth="1.8" viewBox="0 0 24 24">
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-4-4" />
          </svg>
          <input autoComplete="off" onChange={(event) => setSearch(event.target.value)} placeholder="Search categories" type="search" value={search} />
        </label>
        {query !== "" && (
          <p className="cat-count-line" role="status">
            {shownActiveCount > 0
              ? `Showing ${shownActiveCount} of ${activeCount} active categories`
              : `No active matches for “${search.trim()}”`}
            {shownArchived.length > 0 && ` · ${shownArchived.length} archived ${shownArchived.length === 1 ? "match" : "matches"} shown below`}
          </p>
        )}
      </div>

      <section aria-labelledby="category-expense-heading" className="cat-section">
        <div className="cat-section-head">
          <h2 id="category-expense-heading">Expenses<span>{expense.length}</span></h2>
          <div aria-hidden="true" className="cat-table-head">
            <span /><span>Category</span><span>Spent</span><span>Budget</span><span>Usage</span><span />
          </div>
        </div>
        {expenseUnavailable && <p className="cat-section-note">Spending and budgets could not be loaded for this period.</p>}
        {shownExpense.length === 0
          ? <p className="cat-section-empty">{expense.length === 0 ? "No expense categories yet." : noActiveMatch ? "No matching expense categories." : "No expense categories in this list."}</p>
          : <ul className="cat-rows">{shownExpense.map((row) => <CategoryRowItem key={row.id} row={row} />)}</ul>}
      </section>

      <section aria-labelledby="category-income-heading" className="cat-section">
        <div className="cat-section-head">
          <h2 id="category-income-heading">Income<span>{income.length}</span></h2>
        </div>
        {incomeTotal && (
          <div className="cat-income-total">
            <span className="cat-income-total-label">{incomeTotal.label}</span>
            <span className="cat-income-total-value">{incomeTotal.value}</span>
            {incomeTotal.note && <span className="cat-income-total-note">{incomeTotal.note}</span>}
          </div>
        )}
        {shownIncome.length === 0
          ? <p className="cat-section-empty">{income.length === 0 ? "No income categories yet." : "No matching income categories."}</p>
          : <ul className="cat-rows">{shownIncome.map((row) => <CategoryRowItem key={row.id} row={row} />)}</ul>}
        <p className="cat-footnote">Income is shown as a total. Income categories are not budgeted.</p>
      </section>

      {archived.length > 0 && (
        <Disclosure count={archived.length} key={query ? "searching" : "browsing"} defaultOpen={query !== "" && shownArchived.length > 0} title="Archived">
          {shownArchived.length === 0
            ? <p className="cat-section-empty">No archived matches.</p>
            : <ul className="cat-rows">{shownArchived.map((row) => <CategoryRowItem key={row.id} row={row} />)}</ul>}
        </Disclosure>
      )}
    </div>
  );
}
