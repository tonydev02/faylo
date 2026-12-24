import { notFound } from "next/navigation";
import { CategoriesWorkspace } from "@/components/categories/categories-workspace";
import { parseMonthParameter } from "@/lib/dashboard/presentation";
import { getMonthlyBudget, getReportingPeriod, listMonthlyCategoryIncome, listMonthlyCategorySpending, listMonthlyDashboardTotals, listReportingPeriods } from "@/lib/dashboard/repository";
import type { ReportingPeriod } from "@/lib/dashboard/reporting-period";
import { requireOwner } from "@/lib/auth/server";
import { listTransactionSetup } from "@/lib/transactions/repository";
import { validateTransactionId } from "@/lib/transactions/validation";
import { parseCategoryTab } from "@/lib/categories/tabs";
import { MONTHLY_SELECTION } from "@/lib/categories/figures";

export const dynamic = "force-dynamic";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function scalar(query: Record<string, string | string[] | undefined>, key: string): string {
  return typeof query[key] === "string" ? query[key] : "";
}

function categoryNotice(query: Record<string, string | string[] | undefined>): "categoryCreated" | "categorySaved" | "categoryArchived" | null {
  const notice = scalar(query, "categoryCreated") === "1" ? "categoryCreated"
    : scalar(query, "categorySaved") === "1" ? "categorySaved"
      : scalar(query, "categoryArchived") === "1" ? "categoryArchived" : null;
  return notice;
}

export default async function CategoriesPage({ searchParams }: { searchParams: SearchParams }) {
  const [owner, query] = await Promise.all([requireOwner(), searchParams]);
  const [setupResult, periodsResult] = await Promise.all([
    listTransactionSetup(owner.id),
    listReportingPeriods(owner.id, 12),
  ]);
  const periods = periodsResult.ok ? periodsResult.value : [];
  const currentPeriod = periods[0] ?? null;
  const selectedId = scalar(query, "selected") || null;
  const creating = scalar(query, "create") === "category";
  // The monthly budget drawer (#145) is selected by ?selected=monthly, which is not a category id.
  const monthlySelected = selectedId === MONTHLY_SELECTION;
  if (selectedId && (creating || (!monthlySelected && !validateTransactionId(selectedId)))) notFound();

  // The month parameter names a reporting period (#103). It is clamped to the current period, which comes from the
  // database; a period older than the recent list is looked up directly.
  let period: ReportingPeriod | null = null;
  if (currentPeriod !== null) {
    const requestedKey = parseMonthParameter(scalar(query, "month") || undefined, currentPeriod.periodKey);
    period = periods.find((candidate) => candidate.periodKey === requestedKey) ?? null;
    if (period === null) {
      const lookup = await getReportingPeriod(owner.id, requestedKey);
      period = lookup.ok ? lookup.value : null;
    }
  }
  const [categoryRowsResult, monthlyTotalsResult, monthlyBudgetResult, categoryIncomeResult] = period === null
    ? [null, null, null, null]
    : await Promise.all([
      listMonthlyCategorySpending(owner.id, period.periodKey),
      listMonthlyDashboardTotals(owner.id, period.periodKey, 1),
      getMonthlyBudget(owner.id, period.periodKey),
      listMonthlyCategoryIncome(owner.id, period.periodKey),
    ]);
  if (selectedId && !monthlySelected && setupResult.ok && !setupResult.value.categories.some((category) => category.id === selectedId)) notFound();

  return <CategoriesWorkspace
    categories={setupResult.ok ? setupResult.value.categories : null}
    categoryIncome={categoryIncomeResult !== null && categoryIncomeResult.ok ? categoryIncomeResult.value : null}
    categoryRows={categoryRowsResult !== null && categoryRowsResult.ok ? categoryRowsResult.value : null}
    creating={creating}
    currentPeriodKey={currentPeriod?.periodKey ?? null}
    email={owner.email}
    monthlyBudget={monthlyBudgetResult !== null && monthlyBudgetResult.ok ? monthlyBudgetResult.value : null}
    monthlyBudgetUnavailable={monthlyBudgetResult !== null && !monthlyBudgetResult.ok}
    monthlyTotals={monthlyTotalsResult !== null && monthlyTotalsResult.ok ? monthlyTotalsResult.value : null}
    notice={categoryNotice(query)}
    period={period}
    periods={periods}
    selectedId={selectedId}
    tab={parseCategoryTab(scalar(query, "tab"))}
  />;
}
