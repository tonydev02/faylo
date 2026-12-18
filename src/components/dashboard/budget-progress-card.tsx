import Link from "next/link";
import { formatMoney } from "@/lib/accounts/money";
import { Amount } from "@/components/dashboard/amount-visibility";
import { budgetShareText, buildBudgetRanking, type BudgetRankItem } from "@/lib/dashboard/month-cards";
import type { MonthlyCategorySpending } from "@/lib/dashboard/repository";
import { CARD, EMPTY_BOX, LINK_ACTION, TITLE, monthTag, percentTextTone, percentTone } from "@/components/dashboard/card-chrome";

function money(amount: string): string {
  return formatMoney(amount, "JPY");
}

function BudgetLine({ item }: { item: BudgetRankItem }) {
  const { progress } = item;
  if (progress.status === "incomplete") {
    const resolved = progress.resolvedJpyTotal;
    return (
      <>
        <div className="flex items-baseline justify-between gap-3">
          <span className="min-w-0 break-words text-[15px] text-ink">{item.label}</span>
          <span className="shrink-0 text-[13px] font-medium text-[#e6b6a1]">Incomplete</span>
        </div>
        <div className="mt-2 flex flex-wrap justify-between gap-x-3 gap-y-1 text-[13px] text-muted">
          <span>{resolved === null ? <>Rate missing · <Amount>{money(item.limitJpy)}</Amount> budget</> : <>At least <Amount>{money(resolved)}</Amount> of <Amount>{money(item.limitJpy)}</Amount></>}</span>
          <span>{progress.unresolvedCount} unresolved</span>
        </div>
      </>
    );
  }
  if (progress.status === "zero_limit") {
    return (
      <>
        <div className="flex items-baseline justify-between gap-3">
          <span className="min-w-0 break-words text-[15px] text-ink">{item.label}</span>
          <span className="shrink-0 text-[13px] font-medium text-muted">Zero limit</span>
        </div>
        <div className="mt-2 flex flex-wrap justify-between gap-x-3 gap-y-1 text-[13px] text-muted">
          <span><Amount>{money(progress.spentJpy)}</Amount> of <Amount>{money(item.limitJpy)}</Amount></span>
        </div>
      </>
    );
  }
  if (progress.status !== "complete") return null;
  // The share shown and the bar colour both come from the same truncated one-decimal value.
  const share = budgetShareText(progress) ?? "0.0";
  const percent = Number(share);
  const overBy = progress.remainingJpy.startsWith("-") ? progress.remainingJpy.slice(1) : null;
  return (
    <>
      <div className="flex items-baseline justify-between gap-3">
        <span className="min-w-0 break-words text-[15px] text-ink">{item.label}</span>
        <Amount className={`shrink-0 text-[15px] font-medium tabular-nums ${percentTextTone(percent)}`}>{`${share}%`}</Amount>
      </div>
      <div aria-label={`${item.label} budget progress`} aria-valuemax={100} aria-valuemin={0} aria-valuenow={progress.fillPercent} className="mt-2 h-2 overflow-hidden rounded-full bg-[#333632]" role="progressbar">
        <div className={`h-full rounded-full ${percentTone(percent)}`} style={{ width: `${progress.fillPercent}%` }} />
      </div>
      <div className="mt-2 flex flex-wrap justify-between gap-x-3 gap-y-1 text-[13px] text-muted">
        <span className="tabular-nums"><Amount>{money(progress.spentJpy)}</Amount> of <Amount>{money(item.limitJpy)}</Amount></span>
        <span className="tabular-nums text-[#d5d9d6]">{overBy === null ? <><Amount>{money(progress.remainingJpy)}</Amount> left</> : <><Amount>{money(overBy)}</Amount> over</>}</span>
      </div>
    </>
  );
}

export function BudgetProgressCard({
  categoryRows,
  monthStart,
}: {
  categoryRows: MonthlyCategorySpending[] | null;
  monthStart: string;
}) {
  const ranking = categoryRows === null ? null : buildBudgetRanking(categoryRows);
  const budgetsHref = `/categories?month=${monthStart.slice(0, 7)}`;
  return (
    <section aria-labelledby="budget-progress-title" className={CARD}>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <h2 className={TITLE} id="budget-progress-title">Budget progress</h2>
        <p className="text-[13px] text-muted">{monthTag(monthStart)}</p>
      </div>
      {ranking === null ? (
        <p className="account-form-message mt-5" role="alert">Budget progress is unavailable. Check the dashboard reporting migration.</p>
      ) : ranking.budgetedCount === 0 ? (
        <div className={`mt-4 ${EMPTY_BOX}`}>
          No budgets set for this month. <Link className="font-medium text-mint underline underline-offset-4" href={budgetsHref}>Set a budget</Link>
        </div>
      ) : (
        <>
          <ul className="my-5 grid flex-1 content-evenly gap-5">
            {ranking.items.map((item) => <li key={item.categoryId}><BudgetLine item={item} /></li>)}
          </ul>
          <div className="mt-auto flex flex-wrap items-end justify-between gap-x-4 gap-y-2 border-t border-border pt-3">
            {ranking.unresolvedTransactionCount > 0
              ? <p className="text-[12px] text-[#e2d2a3]">Incomplete · a rate is missing for {ranking.unresolvedTransactionCount} {ranking.unresolvedTransactionCount === 1 ? "transaction" : "transactions"} in budgeted categories.</p>
              : <span />}
            <Link className={LINK_ACTION} href={budgetsHref}>All budgets</Link>
          </div>
        </>
      )}
    </section>
  );
}
