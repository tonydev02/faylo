"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, type KeyboardEvent } from "react";
import { Icon } from "@/components/app-shell";
import { Disclosure } from "@/components/ui/disclosure";
import { CategoryIcon } from "@/components/categories/category-icon";
import { CATEGORY_TABS, nextCategoryTab, type CategoryTab } from "@/lib/categories/tabs";
import { categoryIconTint } from "@/lib/categories/tints";
import type { CategoryIconKey } from "@/lib/categories/icons";
import type { UsageBand } from "@/lib/categories/usage";

// One category row as the server describes it (#128). Every amount, percentage and note is computed on the server
// from the same reads as before; this component only filters and lays them out.
export type CategoryRowView = {
  id: string;
  name: string;
  icon: CategoryIconKey;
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

export type CategoryTabList = { active: CategoryRowView[]; archived: CategoryRowView[] };

export type CategoryListsProps = {
  // The selected tab, from the URL (#144).
  tab: CategoryTab;
  // The link for each tab, which keeps the other URL state (month, drawer) as the server built it.
  tabHrefs: Record<CategoryTab, string>;
  expense: CategoryTabList;
  income: CategoryTabList;
  incomeTotal: { label: string; value: string; note: string | null } | null;
  expenseUnavailable: boolean;
  // The add form, for the empty state of either tab (#144).
  addHref: string;
};

const BAND_LABEL: Record<UsageBand, string> = {
  none: "No budget",
  zero: "Zero budget",
  green: "Under 80%",
  amber: "80% to 100%",
  red: "Over 100%",
};

const TAB_ID: Record<CategoryTab, string> = { expense: "category-tab-expense", income: "category-tab-income" };
const PANEL_ID = "category-tabpanel";

function matches(row: CategoryRowView, query: string): boolean {
  if (!query) return true;
  return `${row.name} ${row.parentName ?? ""}`.toLowerCase().includes(query);
}

// The line under a name: the parent category, or Archived. Expense and Income are shown by the tab, not per row.
function rowContext(row: CategoryRowView): string | null {
  if (row.archived) return "Archived";
  return row.parentName;
}

function CategoryRowItem({ row }: { row: CategoryRowView }) {
  const context = rowContext(row);
  // On phone the budget sits on the usage line, after the percentage (as in the mockup); on desktop it has its own column.
  const phoneBudget = row.budgetText?.startsWith("¥") ? `of ${row.budgetText}` : row.budgetText;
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
        <span aria-hidden="true" className="cat-tile" data-kind={row.kind} data-tint={categoryIconTint(row.icon)}><CategoryIcon icon={row.icon} /></span>
        <span className="cat-row-main">
          <span className="cat-row-name" title={row.name}>{row.name}</span>
          {context && <span className="cat-row-context">{context}</span>}
        </span>
        {row.kind === "expense" && (
          <>
            <span className="cat-row-spent">
              <span className="cat-row-amount">{row.spentText ?? "—"}</span>
              {row.spentNote && <span className="cat-row-sub">{row.spentNote}</span>}
            </span>
            <span className="cat-row-budget">{row.budgetText ?? "—"}</span>
            <span className="cat-row-usage">
              <span className="cat-usage-line">
                {row.usage
                  ? (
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
                  )
                  : <span aria-hidden="true" className="cat-usage-spacer" />}
                <span className="cat-percent" data-band={row.usage?.percentLabel ? row.usage.band : "none"}>
                  {row.usage?.percentLabel ? `${row.usage.percentLabel}%` : "—"}
                </span>
                <span className="cat-row-budget-inline">{phoneBudget ?? "—"}</span>
              </span>
              {row.note && <span className="cat-row-note" data-band={row.usage?.band}>{row.note}</span>}
            </span>
          </>
        )}
        {row.kind === "income" && <span className="cat-row-spent cat-row-income-note">Not budgeted</span>}
        {row.kind === "income" && <span className="cat-row-budget" />}
        {row.kind === "income" && <span className="cat-row-usage" />}
        <svg aria-hidden="true" className="cat-row-chevron" fill="none" focusable="false" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" viewBox="0 0 24 24">
          <path d="m9 6 6 6-6 6" />
        </svg>
      </Link>
    </li>
  );
}

function TableHead({ kind }: { kind: CategoryTab }) {
  return (
    <div aria-hidden="true" className="cat-table-head">
      {kind === "expense"
        ? <><span /><span>Category</span><span>Spent</span><span>Budget</span><span>Usage</span><span /></>
        : <><span /><span>Category</span><span /><span /><span /><span /></>}
    </div>
  );
}

export function CategoryLists({ tab, tabHrefs, expense, income, incomeTotal, expenseUnavailable, addHref }: CategoryListsProps) {
  const router = useRouter();
  const [search, setSearch] = useState("");
  const tabRefs = useRef<Record<CategoryTab, HTMLAnchorElement | null>>({ expense: null, income: null });
  const query = search.trim().toLowerCase();
  const list = tab === "income" ? income : expense;
  const shown = list.active.filter((row) => matches(row, query));
  const shownArchived = list.archived.filter((row) => matches(row, query));
  const activeCount = list.active.length;
  const noActiveMatch = query !== "" && shown.length === 0;

  // Arrow keys and Home/End move between the tabs and open the one reached, as the server renders it (the URL changes).
  function handleTabKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const next = nextCategoryTab(tab, event.key);
    if (next === null) return;
    event.preventDefault();
    tabRefs.current[next]?.focus();
    router.push(tabHrefs[next], { scroll: false });
  }

  return (
    <div className="cat-lists">
      <div className="cat-toolbar">
        <div aria-label="Category type" className="cat-tabs" onKeyDown={handleTabKeyDown} role="tablist">
          {CATEGORY_TABS.map((key) => {
            const selected = key === tab;
            const count = key === "income" ? income.active.length : expense.active.length;
            return (
              <Link
                aria-controls={PANEL_ID}
                aria-selected={selected}
                className="cat-tab"
                href={tabHrefs[key]}
                id={TAB_ID[key]}
                key={key}
                ref={(element) => { tabRefs.current[key] = element; }}
                role="tab"
                scroll={false}
                tabIndex={selected ? 0 : -1}
              >
                {key === "income" ? `Income (${count})` : `Expenses (${count})`}
              </Link>
            );
          })}
        </div>
        <label className="cat-search">
          <span className="sr-only">Search categories</span>
          <svg aria-hidden="true" className="cat-search-icon" fill="none" focusable="false" stroke="currentColor" strokeLinecap="round" strokeWidth="1.8" viewBox="0 0 24 24">
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-4-4" />
          </svg>
          <input autoComplete="off" onChange={(event) => setSearch(event.target.value)} placeholder="Search categories" type="search" value={search} />
        </label>
      </div>
      {query !== "" && (
        <p className="cat-count-line" role="status">
          {shown.length > 0
            ? `Showing ${shown.length} of ${activeCount} active categories`
            : `No active matches for “${search.trim()}”`}
          {shownArchived.length > 0 && ` · ${shownArchived.length} archived ${shownArchived.length === 1 ? "match" : "matches"} shown below`}
        </p>
      )}

      <div aria-labelledby={TAB_ID[tab]} className="cat-list-card" id={PANEL_ID} role="tabpanel">
        {tab === "income" && incomeTotal && (
          <div className="cat-income-total">
            <span className="cat-income-total-label">{incomeTotal.label}</span>
            <span className="cat-income-total-value">{incomeTotal.value}</span>
            {incomeTotal.note && <span className="cat-income-total-note">{incomeTotal.note}</span>}
          </div>
        )}
        {tab === "expense" && expenseUnavailable && <p className="cat-section-note">Spending and budgets could not be loaded for this period.</p>}
        {(shown.length > 0 || shownArchived.length > 0) && <TableHead kind={tab} />}
        {shown.length > 0 && <ul className="cat-rows">{shown.map((row) => <CategoryRowItem key={row.id} row={row} />)}</ul>}
        {shown.length === 0 && list.active.length === 0 && list.archived.length === 0 && query === "" && (
          <div className="cat-empty-state cat-empty-panel">
            <h2>{tab === "income" ? "No income categories yet" : "No categories yet"}</h2>
            <p>{tab === "income"
              ? "Add an income category to start classifying income."
              : "Add an expense or income category to start classifying transactions. Budgets can be set on expense categories."}
            </p>
            <Link className="page-add-button page-add-button--filled cat-empty-add" data-confirm-discard="true" href={addHref} scroll={false}>
              <Icon className="size-4" name="plus" />
              <span>Add category</span>
            </Link>
          </div>
        )}
        {shown.length === 0 && noActiveMatch && shownArchived.length === 0 && (
          <p className="cat-section-empty">{tab === "income" ? "No matching income categories." : "No matching expense categories."}</p>
        )}
        {list.archived.length > 0 && (
          <Disclosure className="cat-archived" count={list.archived.length} key={query ? "searching" : "browsing"} defaultOpen={query !== "" && shownArchived.length > 0} title="Archived">
            {shownArchived.length === 0
              ? <p className="cat-section-empty">No archived matches.</p>
              : <ul className="cat-rows">{shownArchived.map((row) => <CategoryRowItem key={row.id} row={row} />)}</ul>}
          </Disclosure>
        )}
        {tab === "income" && <p className="cat-footnote">Income is shown as a total. Income categories are not budgeted.</p>}
      </div>
    </div>
  );
}
