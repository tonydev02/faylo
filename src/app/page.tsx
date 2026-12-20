import { cookies } from "next/headers";
import { DashboardView } from "@/components/dashboard/dashboard-view";
import { AMOUNT_VISIBILITY_COOKIE, amountsHiddenFromCookie } from "@/lib/dashboard/amount-visibility-cookie";
import { parseMonthParameter } from "@/lib/dashboard/presentation";
import {
  getReportingPeriod,
  listMonthlyCategorySpending,
  listMonthlyDailyCashFlow,
  listMonthlyDashboardTotals,
  listReportingPeriods,
  listUnresolvedMonthlyCurrencies,
} from "@/lib/dashboard/repository";
import type { ReportingPeriod } from "@/lib/dashboard/reporting-period";
import { requireOwner } from "@/lib/auth/server";
import { dateInTimezone } from "@/lib/transactions/presentation";
import { getUserTimezone, listTransactionSetup, listTransactions, type TransactionFilters } from "@/lib/transactions/repository";
import { tokyoDateToday } from "@/lib/transactions/fx-types";
import { convertTrackedAssets, isTrackedAssetAccount } from "@/lib/tracked-assets/conversion.ts";
import { buildTrackedAssetLine, TRACKED_ASSET_LINE_WINDOWS } from "@/lib/tracked-assets/balance-line.ts";
import { loadTrackedAssetDailyBalances } from "@/lib/tracked-assets/balance-history";
import { loadTrackedAssetRates } from "@/lib/tracked-assets/rate-refresh";

export const dynamic = "force-dynamic";

const RECENT_ACTIVITY_FILTERS: TransactionFilters = { search: "", kind: "all", status: "posted", occurredFrom: "", occurredThrough: "", missingJpyConversion: false };

type DashboardSearchParams = Promise<{ month?: string | string[] }>;

export default async function HomePage({ searchParams }: { searchParams: DashboardSearchParams }) {
  const owner = await requireOwner();
  const timezone = await getUserTimezone(owner.id);
  const params = await searchParams;
  const requestedMonth = typeof params.month === "string" ? params.month : undefined;
  const cookieStore = await cookies();
  const amountsHidden = amountsHiddenFromCookie(cookieStore.get(AMOUNT_VISIBILITY_COOKIE)?.value);
  const today = dateInTimezone(new Date(), timezone);
  // Tracked Assets (#68) converts only included bank and cash balances, so only their currencies need a rate.
  // The rate refresh waits only for the account setup it depends on and runs alongside the other queries.
  const setupPromise = listTransactionSetup(owner.id);
  const trackedRatesPromise = setupPromise.then((setup) => setup.ok ? loadTrackedAssetRates({
    currencyCodes: setup.value.accounts
      .filter(isTrackedAssetAccount)
      .map((account) => account.currencyCode),
    today,
    timezone,
  }) : []);
  // The Tracked Assets line (#70) reads one owner-scoped daily history for 90 days; 7D and 30D are sliced from it.
  const trackedHistoryPromise = loadTrackedAssetDailyBalances(today);
  // Reporting periods (#101): the recent list gives the current period and the picker; every bound comes from the database.
  const periodsResult = await listReportingPeriods(owner.id, 12);
  const periods = periodsResult.ok ? periodsResult.value : [];
  const currentPeriod = periods[0] ?? null;
  // The requested month is clamped to the current period; a month older than the recent list is looked up directly.
  const selectedKey = currentPeriod === null ? null : parseMonthParameter(requestedMonth, currentPeriod.periodKey);
  let selectedPeriod: ReportingPeriod | null = null;
  if (selectedKey !== null) {
    selectedPeriod = periods.find((period) => period.periodKey === selectedKey) ?? null;
    if (selectedPeriod === null) {
      const lookup = await getReportingPeriod(owner.id, selectedKey);
      selectedPeriod = lookup.ok ? lookup.value : null;
    }
  }
  const periodDataPromise = selectedPeriod === null
    ? Promise.resolve(null)
    : Promise.all([
      listMonthlyDashboardTotals(owner.id, selectedPeriod.periodKey, 6),
      listMonthlyDailyCashFlow(owner.id, selectedPeriod),
      listMonthlyCategorySpending(owner.id, selectedPeriod.periodKey),
    ]);
  const [periodData, setupResult, historyResult, trackedRates, trackedHistory] = await Promise.all([
    periodDataPromise,
    setupPromise,
    listTransactions(owner.id, RECENT_ACTIVITY_FILTERS, 1),
    trackedRatesPromise,
    trackedHistoryPromise,
  ]);
  const totalsResult = periodData?.[0] ?? null;
  const dailyResult = periodData?.[1] ?? null;
  const categoryResult = periodData?.[2] ?? null;

  const trackedAccounts = setupResult.ok ? setupResult.value.accounts : null;
  const trackedAssets = trackedAccounts === null ? null : convertTrackedAssets({ accounts: trackedAccounts, rates: trackedRates, today });
  // Accounts the card total leaves out are left out of the line too, so the line's last day agrees with the total.
  const trackedExcludedIds = trackedAssets === null ? [] : trackedAssets.accounts.filter((account) => account.status !== "converted").map((account) => account.id);
  const trackedLines = trackedHistory === null ? null : TRACKED_ASSET_LINE_WINDOWS.map((days) => buildTrackedAssetLine({
    rows: trackedHistory,
    rates: trackedRates,
    today,
    days,
    excludedAccountIds: trackedExcludedIds,
  }));

  // Names of unresolved currencies are only needed when the period has an unresolved conversion.
  const periodHasUnresolved = selectedPeriod !== null && totalsResult !== null && totalsResult.ok
    && totalsResult.value.some((row) => row.monthStart === selectedPeriod.periodKey && row.unresolvedTransactionCount > 0);
  const unresolvedResult = periodHasUnresolved && selectedPeriod !== null ? await listUnresolvedMonthlyCurrencies(owner.id, selectedPeriod) : null;
  const unresolvedCurrencies = unresolvedResult === null ? [] : unresolvedResult.ok ? unresolvedResult.value : null;

  // Period selection scopes monthly reports; this setup lookup returns the latest account projections.
  return <DashboardView
    accounts={setupResult.ok ? setupResult.value.accounts : null}
    trackedAssets={trackedAssets}
    trackedLines={trackedLines}
    categoryRows={categoryResult !== null && categoryResult.ok ? categoryResult.value : null}
    currentPeriodKey={currentPeriod?.periodKey ?? null}
    amountsHidden={amountsHidden}
    email={owner.email}
    period={selectedPeriod}
    periods={periods}
    monthlyTotals={totalsResult !== null && totalsResult.ok ? totalsResult.value : null}
    dailyCashFlow={dailyResult !== null && dailyResult.ok ? dailyResult.value : null}
    unresolvedCurrencies={unresolvedCurrencies}
    recentFxToday={tokyoDateToday()}
    today={today}
    recentTransactions={historyResult.ok ? historyResult.value.rows : null}
    timezone={timezone}
  />;
}
