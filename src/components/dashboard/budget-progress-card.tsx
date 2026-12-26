import Link from "next/link";
import { formatMoney } from "@/lib/accounts/money";
import { RATE_MISSING } from "@/lib/missing-rate-labels";
import { Amount } from "@/components/dashboard/amount-visibility";
import { PARENT_ROW_LIMIT, budgetShareText, buildBudgetRanking, categoriesHref, type BudgetRankItem } from "@/lib/dashboard/month-cards";
import type { MonthlyCategoryRollupRow } from "@/lib/categories/rollup";
import { CARD, EMPTY_BOX, LINK_ACTION, percentTextTone, percentTone } from "@/components/dashboard/card-chrome";
import { BudgetBar } from "@/components/dashboard/budget-bar";
import { CategoryCardHeader, CategoryRowLink, MoreLink } from "@/components/dashboard/category-card-parts";

function money(amount: string): string {
  return formatMoney(amount, "JPY");
}

// href is null before the category setup: the name is plain text then, and the row has no link.
function BudgetLine({ item, href }: { item: BudgetRankItem; href: string | null }) {
  const { progress } = item;
  const name = href === null ? item.label : <CategoryRowLink href={href} name={item.label} />;
  if (progress.status === "incomplete") {
    const resolved = progress.resolvedJpyTotal;
    return (
      <>
        <div className="flex items-baseline justify-between gap-3">
          <span className="min-w-0 break-words text-[15px] text-ink">{name}</span>
          <span className="shrink-0 text-[13px] font-medium text-amber">{RATE_MISSING}</span>
        </div>
        <div className="mt-2 flex flex-wrap justify-between gap-x-3 gap-y-1 text-[13px] text-muted">
          <span>{resolved === null ? <><Amount>{money(item.limitJpy)}</Amount> budget</> : <>At least <Amount>{money(resolved)}</Amount> of <Amount>{money(item.limitJpy)}</Amount></>}</span>
          <span className="text-amber">{progress.unresolvedCount} {progress.unresolvedCount === 1 ? "rate" : "rates"} missing</span>
        </div>
      </>
    );
  }
  if (progress.status === "zero_limit") {
    return (
      <>
        <div className="flex items-baseline justify-between gap-3">
          <span className="min-w-0 break-words text-[15px] text-ink">{name}</span>
          <span className="shrink-0 text-[13px] font-medium text-muted">Zero limit</span>
        </div>
        <div className="mt-2 flex flex-wrap justify-between gap-x-3 gap-y-1 text-[13px] text-muted">
          <span><Amount>{money(progress.spentJpy)}</Amount> of <Amount>{money(item.limitJpy)}</Amount></span>
        </div>
      </>
    );
  }
  if (progress.status !== "complete") return null;
  // The share shown and the bar colour both come from the same truncated two-decimal value.
  const share = budgetShareText(progress) ?? "0.00";
  const percent = Number(share);
  const overBy = progress.remainingJpy.startsWith("-") ? progress.remainingJpy.slice(1) : null;
  return (
    <>
      <div className="flex items-baseline justify-between gap-3">
        <span className="min-w-0 break-words text-[15px] text-ink">{name}</span>
        <Amount className={`shrink-0 font-medium tabular-nums ${href === null ? "text-[15px]" : "text-[13px]"} ${percentTextTone(percent)}`}>{`${share}%`}</Amount>
      </div>
      <BudgetBar fillPercent={progress.fillPercent} label={item.label} toneClass={percentTone(percent)} />
      <div className="mt-2 flex flex-wrap justify-between gap-x-3 gap-y-1 text-[13px] text-muted">
        <span className="tabular-nums"><Amount>{money(progress.spentJpy)}</Amount> of <Amount>{money(item.limitJpy)}</Amount></span>
        <span className={`tabular-nums ${overBy !== null && href !== null ? "text-rose" : "text-fog"}`}>
          {overBy === null
            ? <><Amount>{money(progress.remainingJpy)}</Amount> left</>
            : href === null ? <><Amount>{money(overBy)}</Amount> over</> : <>Over by <Amount>{money(overBy)}</Amount></>}
        </span>
      </div>
    </>
  );
}

export function BudgetProgressCard({
  categoryRows,
  periodKey,
  periodName,
  twoLayer,
}: {
  categoryRows: MonthlyCategoryRollupRow[] | null;
  periodKey: string | null;
  periodName: string | null;
  // Whether the category setup has run (#201): parents with links, else the flat card.
  twoLayer: boolean;
}) {
  const ranking = categoryRows === null ? null : buildBudgetRanking(categoryRows, twoLayer ? PARENT_ROW_LIMIT : undefined);
  const budgetsHref = categoriesHref(periodKey);
  return (
    <section aria-labelledby="budget-progress-title" className={CARD}>
      <CategoryCardHeader id="budget-progress-title" periodName={twoLayer ? periodName : null} title="Budget progress" />
      {ranking === null ? (
        <p className="account-form-message mt-5" role="alert">Budget progress is unavailable. Check the dashboard reporting migration.</p>
      ) : ranking.budgetedCount === 0 ? (
        <div className={`mt-4 ${EMPTY_BOX}`}>
          No budgets set for this period. <Link className="font-medium text-mint underline underline-offset-4" href={budgetsHref}>Set a budget</Link>
        </div>
      ) : (
        <>
          <ul className={twoLayer ? "my-3 divide-y divide-border" : "my-5 grid flex-1 content-evenly gap-5"}>
            {ranking.items.map((item) => (
              <li className={twoLayer ? "relative py-3" : undefined} key={item.categoryId}>
                <BudgetLine href={twoLayer ? categoriesHref(periodKey, item.categoryId) : null} item={item} />
              </li>
            ))}
          </ul>
          <div className="mt-auto flex flex-wrap items-end justify-between gap-x-4 gap-y-2 border-t border-border pt-3">
            {ranking.unresolvedTransactionCount > 0
              ? <p className="text-[12px] text-amber">{RATE_MISSING} for {ranking.unresolvedTransactionCount} {ranking.unresolvedTransactionCount === 1 ? "transaction" : "transactions"} in budgeted categories.</p>
              : twoLayer ? null : <span />}
            {twoLayer
              ? <MoreLink count={ranking.budgetedCount - ranking.items.length} href={budgetsHref} noun="budgets" />
              : <Link className={LINK_ACTION} href={budgetsHref}>All budgets</Link>}
          </div>
        </>
      )}
    </section>
  );
}
