import { notFound } from "next/navigation";
import { CategoriesWorkspace } from "@/components/categories/categories-workspace";
import { parseMonthParameter } from "@/lib/dashboard/presentation";
import { latestPeriodKey } from "@/lib/dashboard/period-navigation";
import { getMonthlyBudget, getReportingPeriod, getReportingPeriodSettings, listEarliestPeriodKey, listMonthlyCategoryIncome, listMonthlyDashboardTotals, listReportingPeriods } from "@/lib/dashboard/repository";
import type { ReportingPeriod } from "@/lib/dashboard/reporting-period";
import { requireOwner } from "@/lib/auth/server";
import { listTransactionSetup } from "@/lib/transactions/repository";
import { validateTransactionId } from "@/lib/transactions/validation";
import { parseCategoryTab } from "@/lib/categories/tabs";
import { MONTHLY_SELECTION } from "@/lib/categories/figures";
import { isCategorySetUp, listMonthlyCategoryRollup } from "@/lib/categories/structure-repository";
import { parseOpenParents } from "@/lib/categories/open-parents";

export const dynamic = "force-dynamic";

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

function scalar(query: Record<string, string | string[] | undefined>, key: string): string {
  return typeof query[key] === "string" ? query[key] : "";
}

const NOTICE_PARAMS = ["categoryCreated", "categorySaved", "categoryArchived", "categoryMoved", "categoriesSetUp"];

function categoryNotice(query: Record<string, string | string[] | undefined>): "categoryCreated" | "categorySaved" | "categoryArchived" | "categoryMoved" | "categoriesSetUp" | null {
  const notice = scalar(query, "categoryCreated") === "1" ? "categoryCreated"
    : scalar(query, "categorySaved") === "1" ? "categorySaved"
      : scalar(query, "categoryArchived") === "1" ? "categoryArchived"
        : scalar(query, "categoryMoved") === "1" ? "categoryMoved"
          : scalar(query, "categoriesSetUp") === "1" ? "categoriesSetUp" : null;
  return notice;
}

export default async function CategoriesPage({ searchParams }: { searchParams: SearchParams }) {
  const [owner, query] = await Promise.all([requireOwner(), searchParams]);
  const [setupResult, periodsResult, setUp] = await Promise.all([
    listTransactionSetup(owner.id),
    listReportingPeriods(owner.id, 12),
    isCategorySetUp(owner.id),
  ]);
  const periods = periodsResult.ok ? periodsResult.value : [];
  const currentPeriod = periods[0] ?? null;
  const selectedId = scalar(query, "selected") || null;
  const creating = scalar(query, "create") === "category";
  // The monthly budget drawer (#145) is selected by ?selected=monthly, which is not a category id.
  const monthlySelected = selectedId === MONTHLY_SELECTION;
  if (selectedId && (creating || (!monthlySelected && !validateTransactionId(selectedId)))) notFound();

  // The period control keeps every other parameter (tab, selected category, create) and drops the one-time save notices (#196).
  const keptParams = Object.fromEntries(Object.entries(query).filter((entry): entry is [string, string] => typeof entry[1] === "string"
    && entry[0] !== "month" && !NOTICE_PARAMS.includes(entry[0])));
  // The month parameter names a reporting period (#103). It may be up to 12 months ahead (#231); anything later falls back to the
  // current period, which comes from the database. A period outside the recent list is looked up directly.
  let period: ReportingPeriod | null = null;
  if (currentPeriod !== null) {
    const requestedKey = parseMonthParameter(scalar(query, "month") || undefined, currentPeriod.periodKey, latestPeriodKey(currentPeriod.periodKey));
    period = periods.find((candidate) => candidate.periodKey === requestedKey) ?? null;
    if (period === null) {
      const lookup = await getReportingPeriod(owner.id, requestedKey);
      period = lookup.ok ? lookup.value : null;
    }
  }
  // The earliest period the control reaches (#196), read with the period of the owner's earliest transaction.
  // The period start day (#196 note) is read in the same batch as the earliest period.
  const [earliestResult, periodSettingsResult] = await Promise.all([
    currentPeriod === null ? null : listEarliestPeriodKey(owner.id, currentPeriod),
    getReportingPeriodSettings(owner.id),
  ]);
  const [categoryRowsResult, monthlyTotalsResult, monthlyBudgetResult, categoryIncomeResult] = period === null
    ? [null, null, null, null]
    : await Promise.all([
      listMonthlyCategoryRollup(owner.id, period.periodKey),
      listMonthlyDashboardTotals(owner.id, period.periodKey, 1),
      getMonthlyBudget(owner.id, period.periodKey),
      listMonthlyCategoryIncome(owner.id, period.periodKey),
    ]);
  if (selectedId && !monthlySelected && setupResult.ok && !setupResult.value.categories.some((category) => category.id === selectedId)) notFound();

  return <CategoriesWorkspace
    categories={setupResult.ok ? setupResult.value.categories : null}
    categoryIncome={categoryIncomeResult !== null && categoryIncomeResult.ok ? categoryIncomeResult.value : null}
    categoryRows={categoryRowsResult !== null && categoryRowsResult.ok ? categoryRowsResult.value : null}
    open={parseOpenParents(scalar(query, "open"))}
    setUp={setUp !== false}
    creating={creating}
    currentPeriodKey={currentPeriod?.periodKey ?? null}
    email={owner.email}
    monthlyBudget={monthlyBudgetResult !== null && monthlyBudgetResult.ok ? monthlyBudgetResult.value : null}
    monthlyBudgetUnavailable={monthlyBudgetResult !== null && !monthlyBudgetResult.ok}
    monthlyTotals={monthlyTotalsResult !== null && monthlyTotalsResult.ok ? monthlyTotalsResult.value : null}
    notice={categoryNotice(query)}
    earliestKey={earliestResult !== null && earliestResult.ok ? earliestResult.value : null}
    periodStartDay={periodSettingsResult.ok ? periodSettingsResult.value.startDay : null}
    keptParams={keptParams}
    period={period}
    selectedId={selectedId}
    tab={parseCategoryTab(scalar(query, "tab"))}
  />;
}
