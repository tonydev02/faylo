import { DashboardView } from "@/components/dashboard/dashboard-view";
import { monthEndDate } from "@/lib/dashboard/monthly-summary";
import { monthStartForTimezone, parseMonthParameter } from "@/lib/dashboard/presentation";
import { listMonthlyCategorySpending, listMonthlyDashboardTotals, listUnresolvedMonthlyCurrencies } from "@/lib/dashboard/repository";
import { requireOwner } from "@/lib/auth/server";
import { dateInTimezone } from "@/lib/transactions/presentation";
import { getUserTimezone, listTransactionSetup, listTransactions, type TransactionFilters } from "@/lib/transactions/repository";
import { tokyoDateToday } from "@/lib/transactions/fx-types";
import { convertTrackedAssets } from "@/lib/tracked-assets/conversion.ts";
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
  const [totalsResult, categoryResult, setupResult, historyResult] = await Promise.all([
    listMonthlyDashboardTotals(owner.id, monthStart, 6),
    listMonthlyCategorySpending(owner.id, monthStart),
    listTransactionSetup(owner.id),
    listTransactions(owner.id, RECENT_ACTIVITY_FILTERS, 1),
  ]);

  // Tracked Assets (#68) converts only included bank and cash balances, so only their currencies need a rate.
  const today = dateInTimezone(new Date(), timezone);
  const trackedAccounts = setupResult.ok ? setupResult.value.accounts : null;
  const trackedRates = trackedAccounts === null ? [] : await loadTrackedAssetRates({
    currencyCodes: trackedAccounts
      .filter((account) => account.status === "active" && account.includeInAssets && account.accountKind !== "investment")
      .map((account) => account.currencyCode),
    today,
    timezone,
  });
  const trackedAssets = trackedAccounts === null ? null : convertTrackedAssets({ accounts: trackedAccounts, rates: trackedRates, today });

  // Names of unresolved currencies are only needed when the month has an unresolved conversion.
  const monthHasUnresolved = totalsResult.ok && totalsResult.value.some((row) => row.monthStart === monthStart && row.unresolvedTransactionCount > 0);
  const unresolvedResult = monthHasUnresolved ? await listUnresolvedMonthlyCurrencies(owner.id, monthStart, monthEndDate(monthStart)) : null;
  const unresolvedCurrencies = unresolvedResult === null ? [] : unresolvedResult.ok ? unresolvedResult.value : null;

  // Month selection scopes monthly reports; this setup lookup returns the latest account projections.
  return <DashboardView
    accounts={setupResult.ok ? setupResult.value.accounts : null}
    trackedAssets={trackedAssets}
    categories={setupResult.ok ? setupResult.value.categories : []}
    categoryRows={categoryResult.ok ? categoryResult.value : null}
    currentMonthStart={currentMonthStart}
    email={owner.email}
    monthStart={monthStart}
    monthlyTotals={totalsResult.ok ? totalsResult.value : null}
    unresolvedCurrencies={unresolvedCurrencies}
    recentFxToday={tokyoDateToday()}
    today={today}
    recentTransactions={historyResult.ok ? historyResult.value.rows : null}
    timezone={timezone}
  />;
}
