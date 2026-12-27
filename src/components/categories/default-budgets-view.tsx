import Link from "next/link";
import { AppShell } from "@/components/app-shell";
import { appearanceOf, appearancesOf, type Appearances } from "@/components/categories/categories-workspace";
import { CategoryDrawer } from "@/components/categories/category-drawer";
import { CategoryIcon } from "@/components/categories/category-icon";
import { Expander } from "@/components/categories/category-lists";
import { CopyMonthForm, DefaultBudgetForm, DefaultBudgetsNoticeLine } from "@/components/categories/default-budget-forms";
import { DrawerLeadingTile } from "@/components/categories/drawer-preview";
import { formatMoney } from "@/lib/accounts/money";
import type { DefaultBudgetsModel, DefaultGroup, DefaultRow } from "@/lib/categories/default-budgets";
import { defaultBudgetsHref, type DefaultBudgetsNotice } from "@/lib/categories/default-budgets-link";
import { MONTHLY_SELECTION } from "@/lib/categories/figures";
import { possessive } from "@/lib/categories/possessive";
import { subcategoryPath } from "@/lib/categories/tree";
import { comparisonMonthName } from "@/lib/dashboard/period-navigation";
import type { TransactionCategory } from "@/lib/transactions/repository";

export type DefaultBudgetsData = {
  model: DefaultBudgetsModel;
  categories: TransactionCategory[];
  currentPeriodKey: string;
  // False before the one-time setup (#202): only the overall default can be set then.
  setUp: boolean;
};

const yen = (amount: string) => formatMoney(amount, "JPY");

function DefaultValue({ jpy }: { jpy: string | null }) {
  return <span className="cat-default-value" data-none={jpy === null ? "true" : undefined}>{jpy === null ? "No default" : yen(jpy)}</span>;
}

function EditLink({ href, name, none }: { href: string; name: string; none: boolean }) {
  return <Link className="cat-default-edit" href={href} scroll={false}>{none ? "Set" : "Edit"}<span className="sr-only"> default for {name}</span></Link>;
}

function CategoryRow({ appearances, depth, group, open, row }: { appearances: Appearances; depth: 0 | 1; group: DefaultGroup; open: string[]; row: DefaultRow }) {
  const look = appearanceOf(appearances, row.id);
  const expanded = open.includes(row.id);
  const toggledOpen = expanded ? open.filter((id) => id !== row.id) : [...open, row.id];
  return (
    <div className="cat-default-row" data-depth={depth}>
      {depth === 0 && group.subcategories.length > 0
        ? <Expander expander={{ expanded, href: defaultBudgetsHref({ open: toggledOpen }), controls: `cat-default-subs-${row.id}` }} row={row} />
        : <span aria-hidden="true" className="cat-expander-slot" />}
      <span aria-hidden="true" className="cat-tile" data-kind="expense" data-tint={look.tint}><CategoryIcon icon={look.icon} /></span>
      <span className="cat-default-main">
        <span className="cat-default-name">{row.name}</span>
        <DefaultValue jpy={row.shownJpy} />
        {row.fromSubcategories && <span className="cat-row-src">from subcategories</span>}
      </span>
      <EditLink href={defaultBudgetsHref({ open, selectedId: row.id })} name={row.name} none={row.shownJpy === null} />
    </div>
  );
}

function OverallCard({ model, open }: { model: DefaultBudgetsModel; open: string[] }) {
  const { assigned } = model;
  return (
    <section aria-labelledby="default-overall">
      <h2 className="cat-setup-heading" id="default-overall">Overall</h2>
      <div className="cat-list-card">
        <div className="cat-default-overall">
          <span className="cat-default-main"><span className="cat-default-name">Monthly budget</span><DefaultValue jpy={model.overallJpy} /></span>
          <EditLink href={defaultBudgetsHref({ open, selectedId: MONTHLY_SELECTION })} name="Monthly budget" none={model.overallJpy === null} />
        </div>
        {!model.empty && (
          <div className="cat-default-total">
            <p className="cat-default-total-line">
              <span>Category defaults</span>
              <span>{model.overallJpy === null ? yen(model.categoryTotalJpy) : `${yen(model.categoryTotalJpy)} of ${yen(model.overallJpy)}`}</span>
            </p>
            {assigned && (
              <>
                <span aria-hidden="true" className="cat-bar" data-band={assigned.overJpy === null ? undefined : "red"}><span style={{ width: `${assigned.fillHundredths / 100}%` }} /></span>
                <p className="cat-default-total-foot">{assigned.overJpy === null ? `${yen(assigned.remainingJpy)} not assigned to a category` : `Over by ${yen(assigned.overJpy)}`}</p>
              </>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

function DrawerContent({ data, open, row, group }: { data: DefaultBudgetsData; open: string[]; row: DefaultRow | null; group: DefaultGroup | null }) {
  const { model } = data;
  return (
    <>
      {row === null && model.groups.some((group) => group.shownJpy !== null) && (
        <section className="cat-drawer-section">
          <p className="cat-drawer-label">Category defaults</p>
          <p className="cat-drawer-amount">{yen(model.categoryTotalJpy)}</p>
        </section>
      )}
      <div className="cat-default-form">
        {row?.fromSubcategories && row.shownJpy !== null && <p className="cat-drawer-quiet">From subcategories: {yen(row.shownJpy)}, the sum of their defaults, until this category gets its own.</p>}
        <DefaultBudgetForm
          budget={row === null ? MONTHLY_SELECTION : row.id}
          budgetName={row === null ? "Monthly budget" : group ? subcategoryPath(group.name, row.name) : row.name}
          cancelHref={defaultBudgetsHref({ open })}
          key={row === null ? MONTHLY_SELECTION : row.id}
          limitJpy={(row === null ? model.overallJpy : row.ownJpy) ?? ""}
          open={open.join(",")}
        />
      </div>
    </>
  );
}

export function DefaultBudgetsView({ data, notice, open, selectedId }: { data: DefaultBudgetsData | null; notice: DefaultBudgetsNotice | null; open: string[]; selectedId: string | null }) {
  if (data === null) {
    return (
      <AppShell activeSection="categories" wide>
        <div className="cat-page">
          <Link className="cat-link cat-default-back" href="/categories"><span aria-hidden="true">←</span> Categories</Link>
          <header className="cat-header"><h1>Default budgets</h1></header>
          <div className="cat-empty-state" role="alert">
            <h2>Default budgets unavailable</h2>
            <p>Faylo could not load your default budgets. Nothing was changed.</p>
            <Link className="cat-link" href={defaultBudgetsHref({ open })}>Try again</Link>
          </div>
        </div>
      </AppShell>
    );
  }
  const { model, categories, currentPeriodKey, setUp } = data;
  const month = comparisonMonthName(currentPeriodKey);
  const appearances = appearancesOf(categories);
  // The selected row, and its parent when it is a subcategory. A selection that cannot be edited opens nothing.
  const monthly = selectedId === MONTHLY_SELECTION;
  const parentRow = setUp ? model.groups.find((group) => group.id === selectedId) ?? null : null;
  const subGroup = setUp && !parentRow ? model.groups.find((group) => group.subcategories.some((row) => row.id === selectedId)) ?? null : null;
  const row: DefaultRow | null = parentRow ?? subGroup?.subcategories.find((item) => item.id === selectedId) ?? null;
  const drawerOpen = monthly || row !== null;
  const look = row ? appearanceOf(appearances, row.id) : null;
  const noticeText = notice === null ? null : {
    saved: "Default saved. It applies to this month and later months without a custom value.",
    removed: "Default removed. Past months do not change.",
    copied: `${possessive(month)} budgets are now the default.`,
  }[notice];

  return (
    <AppShell activeSection="categories" wide>
      <div className="cat-page">
        <Link className="cat-link cat-default-back" href="/categories"><span aria-hidden="true">←</span> Categories</Link>
        <header className="cat-header"><h1>Default budgets</h1></header>
        <p className="cat-setup-intro">Changes apply to this month and later months without a custom value. Past months do not change.</p>
        {noticeText && !drawerOpen && <DefaultBudgetsNoticeLine key={notice} takeFocus={notice === "copied"} text={noticeText} />}
        {model.empty && setUp && (
          <section aria-labelledby="default-empty" className="cat-default-empty">
            <h2 id="default-empty">No default yet</h2>
            <p>A default fills in each month’s budgets, so the same numbers do not have to be entered every month.</p>
            {model.monthHasBudgets
              ? (
                <>
                  <CopyMonthForm label={`Use ${possessive(month)} budgets as the default`} periodKey={currentPeriodKey} />
                  <p className="cat-default-small">Copies {possessive(month)} monthly budget and category budgets.</p>
                  <p className="cat-default-small">or set each value below</p>
                </>
              )
              : <p className="cat-default-small">{month} has no budgets to copy. Set each value below.</p>}
          </section>
        )}
        <OverallCard model={model} open={open} />
        <section aria-labelledby="default-categories">
          <h2 className="cat-setup-heading" id="default-categories">Expense categories</h2>
          {!setUp
            ? (
              <div className="cat-setup-offer">
                <p className="cat-setup-note">Defaults for categories are available once your categories are set up.</p>
                <Link className="cat-link" href="/categories/setup">Set up categories</Link>
              </div>
            )
            : (
              <div className="cat-list-card">
                {model.groups.length === 0
                  ? <p className="cat-section-empty">No expense categories yet. Add one on Categories.</p>
                  : (
                    <ul className="cat-rows">
                      {model.groups.map((group) => (
                        <li key={group.id}>
                          <CategoryRow appearances={appearances} depth={0} group={group} open={open} row={group} />
                          {group.subcategories.length > 0 && (
                            <ul className="cat-subs" hidden={!open.includes(group.id)} id={`cat-default-subs-${group.id}`}>
                              {group.subcategories.map((sub) => (
                                <li key={sub.id}><CategoryRow appearances={appearances} depth={1} group={group} open={open} row={sub} /></li>
                              ))}
                            </ul>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
              </div>
            )}
        </section>
      </div>
      <CategoryDrawer
        closeHref={defaultBudgetsHref({ open })}
        leading={look ? <DrawerLeadingTile icon={look.icon} kind="expense" tint={look.tint} /> : undefined}
        open={drawerOpen}
        subtitle={<span className="cat-drawer-meta">{subGroup && row ? `${subcategoryPath(subGroup.name, row.name)} · Default · each month` : "Default · each month"}</span>}
        title={row ? row.name : "Monthly budget"}
      >
        <DrawerContent data={data} group={subGroup} open={open} row={row} />
      </CategoryDrawer>
    </AppShell>
  );
}
