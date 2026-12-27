"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState, type KeyboardEvent } from "react";
import { Icon } from "@/components/shell/icons";
import { Disclosure } from "@/components/ui/disclosure";
import { CategoryIcon } from "@/components/categories/category-icon";
import { CATEGORY_TABS, nextCategoryTab, type CategoryTab } from "@/lib/categories/tabs";
import type { CategoryTint } from "@/lib/categories/tints";
import type { CategoryIconKey } from "@/lib/categories/icons";
import type { UsageBand } from "@/lib/categories/usage";

// Issue #200: one row of the two-layer list as the server describes it. Every amount, percentage and note is computed on the
// server (figures.ts, tree.ts); this component only filters and lays the rows out. A parent row has an expander (the far-left
// button, the only thing that expands or collapses); the rest of a row is a link that opens its drawer.
export type ListRowView = {
  id: string;
  name: string;
  icon: CategoryIconKey;
  tint: CategoryTint;
  kind: "expense" | "income";
  depth: 0 | 1;
  archived: boolean;
  selected: boolean;
  // The drawer for this row (?selected=id, kept with the tab, the period and the expanded parents).
  openHref: string;
  // Parents with subcategories only: the expander's state and the link that flips it.
  expander: { expanded: boolean; href: string; controls: string } | null;
  // Expense rows: spent and its note. Income rows (#130): the received amount and its note, in the same slot.
  spentText: string | null;
  spentNote: string | null;
  budgetText: string | null;
  // A parent with no budget of its own shows the sum of its subcategories, marked "from subcategories" (decision 16).
  budgetFromSubcategories: boolean;
  // The month's own value of a budget that has a default (#192): a "Custom" tag beside the amount on desktop.
  customTag: boolean;
  usage: { band: UsageBand; fillHundredths: number; percentLabel: string | null; valueText: string } | null;
  note: string | null;
  // The line under the name: "Archived", a subcategory's parent, or null.
  context: string | null;
};

export type ListGroupView = { parent: ListRowView; subcategories: ListRowView[] };
export type ListTab = { active: ListGroupView[]; archived: ListGroupView[] };

export type CategoryListsProps = {
  // The selected tab, from the URL (#144).
  tab: CategoryTab;
  // The link for each tab, which keeps the other URL state (month, drawer, expanded parents) as the server built it.
  tabHrefs: Record<CategoryTab, string>;
  expense: ListTab;
  income: ListTab;
  expenseUnavailable: boolean;
  // The add form, for the empty state of either tab (#144).
  addHref: string;
  // Expand all / Collapse all for the expense parents: the link that flips it, and whether every parent is open.
  expandAll: { href: string; allOpen: boolean } | null;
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

function rowMatches(row: ListRowView, query: string): boolean {
  return row.name.toLowerCase().includes(query);
}

// A group is shown when its parent matches, or one of its subcategories does. A parent that matches shows all its subcategories.
// A parent shown only for a matching subcategory opens itself, so the match is visible (#200 W5).
type ShownGroup = ListGroupView & { forceOpen: boolean };
function filterGroups(groups: ListGroupView[], query: string): ShownGroup[] {
  if (query === "") return groups.map((group) => ({ ...group, forceOpen: false }));
  const result: ShownGroup[] = [];
  for (const group of groups) {
    const parentHit = rowMatches(group.parent, query);
    const subHits = group.subcategories.filter((sub) => parentHit || rowMatches(sub, query));
    if (parentHit || subHits.length > 0) {
      result.push({ parent: group.parent, subcategories: parentHit ? group.subcategories : subHits, forceOpen: !parentHit && subHits.length > 0 });
    }
  }
  return result;
}

function countRows(groups: ListGroupView[]): number {
  return groups.reduce((sum, group) => sum + 1 + group.subcategories.length, 0);
}

function ListRowLink({ row }: { row: ListRowView }) {
  // The phone line reads "of ¥6,000" for an amount, and "No budget" or "Unavailable" as they are (#200 W11).
  const phoneBudget = row.budgetText?.startsWith("¥") ? `of ${row.budgetText}` : row.budgetText;
  return (
    <Link
      aria-current={row.selected ? "true" : undefined}
      className={`cat-row-open${row.selected ? " is-selected" : ""}${row.archived ? " is-archived" : ""}`}
      data-confirm-discard="true"
      data-kind={row.kind}
      data-master-item-id={row.id}
      href={row.openHref}
      scroll={false}
    >
      <span aria-hidden="true" className="cat-tile" data-kind={row.kind} data-tint={row.tint}>
        <CategoryIcon icon={row.icon} />
      </span>
      <span className="cat-row-main">
        <span className="cat-row-name" title={row.name}>{row.name}</span>
        {row.context && <span className="cat-row-context">{row.context}</span>}
      </span>
      {row.kind === "expense"
        ? (
          <>
            <span className="cat-row-spent">
              <span className="cat-row-amount">{row.spentText ?? "—"}</span>
              {row.spentNote && <span className="cat-row-sub">{row.spentNote}</span>}
            </span>
            <span className="cat-row-budget" data-custom={row.customTag ? "true" : undefined} data-none={row.budgetText === "No budget" ? "true" : undefined}>
              <span>{row.budgetText ?? "—"}</span>
              {row.customTag && <span className="cat-custom-mini">Custom</span>}
              {row.budgetFromSubcategories && <span className="cat-row-src">from subcategories</span>}
            </span>
            <span className="cat-row-usage">
              <span className="cat-usage-line">
                {row.usage
                  ? (
                    <span
                      aria-label={`${row.name} usage: ${BAND_LABEL[row.usage.band]}`}
                      aria-valuemax={100}
                      aria-valuemin={0}
                      aria-valuenow={Math.min(100, Math.floor(row.usage.fillHundredths / 100))}
                      aria-valuetext={row.usage.valueText}
                      className="cat-bar"
                      data-band={row.usage.band}
                      role="progressbar"
                    >
                      <span style={{ width: `${row.usage.fillHundredths / 100}%` }} />
                    </span>
                  )
                  : <span aria-hidden="true" className="cat-usage-spacer" />}
                <span className="cat-percent" data-band={row.usage?.percentLabel ? row.usage.band : "none"}>
                  {row.usage?.percentLabel ? `${row.usage.percentLabel}%` : ""}
                </span>
                <span className="cat-row-budget-inline">{phoneBudget ?? ""}</span>
              </span>
              {row.budgetFromSubcategories && <span className="cat-row-src cat-row-src-phone">from subcategories</span>}
              {row.note && <span className="cat-row-note" data-band={row.usage?.band}>{row.note}</span>}
            </span>
          </>
        )
        : (
          <>
            <span className="cat-row-spent">
              <span className="cat-row-amount">{row.spentText ?? "—"}</span>
              {row.spentNote && <span className="cat-row-sub">{row.spentNote}</span>}
            </span>
          </>
        )}
    </Link>
  );
}

// The far-left expander: a button with aria-expanded that names its parent. It navigates to the same list with the parent
// added to or removed from the URL's open list, so the state survives opening and closing a drawer and a period change.
export function Expander({ row, expander }: { row: { id: string; name: string }; expander: NonNullable<ListRowView["expander"]> }) {
  const router = useRouter();
  return (
    <button
      aria-controls={expander.controls}
      aria-expanded={expander.expanded}
      id={`cat-expander-${row.id}`}
      aria-label={`${expander.expanded ? "Collapse" : "Expand"} ${row.name}`}
      className="cat-expander"
      onClick={() => router.push(expander.href, { scroll: false })}
      type="button"
    >
      <svg aria-hidden="true" className="cat-expander-chevron" data-open={expander.expanded ? "true" : undefined} fill="none" focusable="false" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" viewBox="0 0 24 24">
        <path d="m9 6 6 6-6 6" />
      </svg>
    </button>
  );
}

function ListGroup({ group, forceOpen = false }: { group: ListGroupView; forceOpen?: boolean }) {
  const { parent, subcategories } = group;
  const expander = parent.expander;
  // A search match opens the parent, so its expander would do nothing visible: the slot stands in for it.
  return (
    <li className="cat-group">
      <div className="cat-row" data-depth={0} data-archived={parent.archived ? "true" : undefined}>
        {expander && !forceOpen ? <Expander expander={expander} row={parent} /> : <span aria-hidden="true" className="cat-expander-slot" />}
        <ListRowLink row={parent} />
      </div>
      {expander && subcategories.length > 0 && (
        <ul className="cat-subs" hidden={!(expander.expanded || forceOpen)} id={expander.controls}>
          {subcategories.map((sub) => (
            <li key={sub.id}>
              <div className="cat-row cat-row-child" data-depth={1} data-archived={sub.archived ? "true" : undefined}>
                <span aria-hidden="true" className="cat-expander-slot" />
                <ListRowLink row={sub} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

function TableHead({ kind }: { kind: CategoryTab }) {
  return (
    <div aria-hidden="true" className="cat-table-head" data-kind={kind}>
      {kind === "expense"
        ? <><span /><span /><span>Category</span><span className="cat-num">Spent</span><span className="cat-num">Budget</span><span>Usage</span></>
        : <><span /><span /><span>Category</span><span /><span /><span className="cat-num">Received</span></>}
    </div>
  );
}

export function CategoryLists({ tab, tabHrefs, expense, income, expenseUnavailable, addHref, expandAll }: CategoryListsProps) {
  const router = useRouter();
  const [search, setSearch] = useState("");
  const tabRefs = useRef<Record<CategoryTab, HTMLAnchorElement | null>>({ expense: null, income: null });
  const query = search.trim().toLowerCase();
  const list = tab === "income" ? income : expense;
  const shown = filterGroups(list.active, query);
  const shownArchived = filterGroups(list.archived, query);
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
        <div className="cat-tools">
          <label className="cat-search">
            <span className="sr-only">Search categories</span>
            <svg aria-hidden="true" className="cat-search-icon" fill="none" focusable="false" stroke="currentColor" strokeLinecap="round" strokeWidth="1.8" viewBox="0 0 24 24">
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-4-4" />
            </svg>
            <input autoComplete="off" onChange={(event) => setSearch(event.target.value)} placeholder="Search categories" type="search" value={search} />
          </label>
          {expandAll && list.active.length > 0 && (
            <Link className="cat-secondary-button cat-expand-all" href={expandAll.href} scroll={false}>{expandAll.allOpen ? "Collapse all" : "Expand all"}</Link>
          )}
        </div>
      </div>
      {query !== "" && (
        <p className="cat-count-line" role="status">
          {shown.length > 0
            ? `Showing ${shown.length} of ${list.active.length} active categories`
            : `No active matches for “${search.trim()}”`}
          {shownArchived.length > 0 && ` · ${countRows(shownArchived)} archived ${countRows(shownArchived) === 1 ? "match" : "matches"} shown below`}
        </p>
      )}

      <div aria-labelledby={TAB_ID[tab]} className="cat-list-card" id={PANEL_ID} role="tabpanel">
        {tab === "expense" && expenseUnavailable && <p className="cat-section-note">Spending and budgets could not be loaded for this period.</p>}
        {(shown.length > 0 || shownArchived.length > 0) && <TableHead kind={tab} />}
        {shown.length > 0 && <ul className="cat-rows">{shown.map((group) => <ListGroup forceOpen={group.forceOpen} group={group} key={group.parent.id} />)}</ul>}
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
              : <ul className="cat-rows">{shownArchived.map((group) => <ListGroup forceOpen={group.forceOpen} group={group} key={group.parent.id} />)}</ul>}
          </Disclosure>
        )}
      </div>
    </div>
  );
}
