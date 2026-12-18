import { cookies } from "next/headers";
import { DashboardView } from "@/components/dashboard/dashboard-view";
import { monthEndDate } from "@/lib/dashboard/monthly-summary";
import { AMOUNT_VISIBILITY_COOKIE, amountsHiddenFromCookie } from "@/lib/dashboard/amount-visibility-cookie";
import { monthStartForTimezone, parseMonthParameter } from "@/lib/dashboard/presentation";
import { listMonthlyCategorySpending, listMonthlyDailyCashFlow, listMonthlyDashboardTotals, listUnresolvedMonthlyCurrencies } from "@/lib/dashboard/repository";
import { requireOwner } from "@/lib/auth/server";
import { dateInTimezone } from "@/lib/transactions/presentation";
import { getUserTimezone, listTransactionSetup, listTransactions, type TransactionFilters } from "@/lib/transactions/repository";
import { tokyoDateToday } from "@/lib/transactions/fx-types";
import { convertTrackedAssets } from "@/lib/tracked-assets/conversion.ts";
import { buildTrackedAssetLine, TRACKED_ASSET_LINE_WINDOWS } from "@/lib/tracked-assets/balance-line.ts";
import { loadTrackedAssetDailyBalances } from "@/lib/tracked-assets/balance-history";
import { loadTrackedAssetRates } from "@/lib/tracked-assets/rate-refresh";

export const dynamic = "force-dynamic";

const RECENT_ACTIVITY_FILTERS: TransactionFilters = { search: "", kind: "all", status: "posted", occurredFrom: "", occurredThrough: "" };

type DashboardSearchParams = Promise<{ month?: string | string[] }>;

export default async function HomePage({ searchParams }: { searchParams: DashboardSearchParams }) {
  const owner = await requireOwner();
  const timezone = await getUserTimezone(owner.id);
  const currentMonthStart = monthStartForTimezone(new Date(), timezone);
  const params = await searchParams;
  const requestedMonth = typeof params.month === "string" ? params.month : undefined;
  const monthStart = parseMonthParameter(requestedMonth, currentMonthStart);
  const cookieStore = await cookies();
  const amountsHidden = amountsHiddenFromCookie(cookieStore.get(AMOUNT_VISIBILITY_COOKIE)?.value);
  const today = dateInTimezone(new Date(), timezone);
  // Tracked Assets (#68) converts only included bank and cash balances, so only their currencies need a rate.
  // The rate refresh waits only for the account setup it depends on and runs alongside the other queries.
  const setupPromise = listTransactionSetup(owner.id);
  const trackedRatesPromise = setupPromise.then((setup) => setup.ok ? loadTrackedAssetRates({
    currencyCodes: setup.value.accounts
      .filter((account) => account.status === "active" && account.includeInAssets && account.accountKind !== "investment")
      .map((account) => account.currencyCode),
    today,
    timezone,
  }) : []);
  // The Tracked Assets line (#70) reads one owner-scoped daily history for 90 days; 7D and 30D are sliced from it.
  const trackedHistoryPromise = loadTrackedAssetDailyBalances(today);
  const [totalsResult, dailyResult, categoryResult, setupResult, historyResult, trackedRates, trackedHistory] = await Promise.all([
    listMonthlyDashboardTotals(owner.id, monthStart, 6),
    listMonthlyDailyCashFlow(owner.id, monthStart),
    listMonthlyCategorySpending(owner.id, monthStart),
    setupPromise,
    listTransactions(owner.id, RECENT_ACTIVITY_FILTERS, 1),
    trackedRatesPromise,
    trackedHistoryPromise,
  ]);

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

  // Names of unresolved currencies are only needed when the month has an unresolved conversion.
  const monthHasUnresolved = totalsResult.ok && totalsResult.value.some((row) => row.monthStart === monthStart && row.unresolvedTransactionCount > 0);
  const unresolvedResult = monthHasUnresolved ? await listUnresolvedMonthlyCurrencies(owner.id, monthStart, monthEndDate(monthStart)) : null;
  const unresolvedCurrencies = unresolvedResult === null ? [] : unresolvedResult.ok ? unresolvedResult.value : null;

  // Month selection scopes monthly reports; this setup lookup returns the latest account projections.
  return <DashboardView
    accounts={setupResult.ok ? setupResult.value.accounts : null}
    trackedAssets={trackedAssets}
    trackedLines={trackedLines}
    categoryRows={categoryResult.ok ? categoryResult.value : null}
    currentMonthStart={currentMonthStart}
    amountsHidden={amountsHidden}
    email={owner.email}
    monthStart={monthStart}
    monthlyTotals={totalsResult.ok ? totalsResult.value : null}
    dailyCashFlow={dailyResult.ok ? dailyResult.value : null}
    unresolvedCurrencies={unresolvedCurrencies}
    recentFxToday={tokyoDateToday()}
    today={today}
    recentTransactions={historyResult.ok ? historyResult.value.rows : null}
    timezone={timezone}
  />;
}
