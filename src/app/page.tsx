import { cookies } from "next/headers";
import { DashboardView } from "@/components/dashboard/dashboard-view";
import { listAllowanceChoices } from "@/lib/accounts/repository";
import { AMOUNT_VISIBILITY_COOKIE, amountsHiddenFromCookie } from "@/lib/dashboard/amount-visibility-cookie";
import { allowanceAccountRows } from "@/lib/dashboard/allowance-accounts";
import { dailyAllowanceFromReads, isAllowanceAccount, type DailyAllowance } from "@/lib/dashboard/daily-allowance";
import { parseMonthParameter } from "@/lib/dashboard/presentation";
import {
  getMonthlyBudget,
  getReportingPeriod,
  getReportingPeriodSettings,
  listEarliestPeriodKey,
  listLaterExpenses,
  listMonthlyDailyCashFlow,
  listMonthlyDashboardTotals,
  listReportingPeriods,
  listUnresolvedMonthlyCurrencies,
} from "@/lib/dashboard/repository";
import type { ReportingPeriod } from "@/lib/dashboard/reporting-period";
import { requireOwner } from "@/lib/auth/server";
import { isCategorySetUp, listMonthlyCategoryRollup } from "@/lib/categories/structure-repository";
import { dateInTimezone } from "@/lib/transactions/presentation";
import { getUserTimezone, listCategoryDisplay, listTransactionSetup, listTransactions, type TransactionFilters } from "@/lib/transactions/repository";
import type { ListCategory } from "@/lib/transactions/list-rows";
import { tokyoDateToday } from "@/lib/transactions/fx-types";
import { isNetWorthAccount } from "@/lib/tracked-assets/conversion.ts";
import { buildNetWorthView } from "@/lib/tracked-assets/net-worth-view.ts";
import { buildTrackedAssetLine, TRACKED_ASSET_LINE_WINDOWS } from "@/lib/tracked-assets/balance-line.ts";
import { loadNetWorthDailyBalances } from "@/lib/tracked-assets/balance-history";
import { loadTrackedAssetRates } from "@/lib/tracked-assets/rate-refresh";
import { loadMarketStrip } from "@/lib/market/strip";
import { listInvestmentAccountStates } from "@/lib/investments/repository";
import { listGoldAccountSummaries } from "@/lib/gold/repository";
import { investmentGainsFor, readAccountCosts } from "@/lib/investments/gain-read";

export const dynamic = "force-dynamic";

const RECENT_ACTIVITY_FILTERS: TransactionFilters = { search: "", kind: "all", status: "posted", occurredFrom: "", occurredThrough: "", categoryId: "", accountId: "", missingJpyConversion: false };

type DashboardSearchParams = Promise<Record<string, string | string[] | undefined>>;

// The accounts the tracked-asset rate read covers: the ones net worth or the Daily allowance counts, and every investment (#109, #279).
type RateAccount = { currencyCode: string; accountKind: "bank" | "cash" | "investment" | "gold"; status: "active" | "archived"; includeInAssets: boolean };
function trackedCurrencyCodes(accounts: readonly RateAccount[], investmentCurrencyCodes: readonly string[]): string[] {
  return [
    ...accounts.filter((account) => isNetWorthAccount(account) || isAllowanceAccount(account)).map((account) => account.currencyCode),
    ...investmentCurrencyCodes,
  ];
}

export default async function HomePage({ searchParams }: { searchParams: DashboardSearchParams }) {
  const owner = await requireOwner();
  const timezone = await getUserTimezone(owner.id);
  const params = await searchParams;
  const requestedMonth = typeof params.month === "string" ? params.month : undefined;
  // Every other parameter survives a period change (#196); only the period itself is replaced.
  const keptParams = Object.fromEntries(Object.entries(params).filter((entry): entry is [string, string] => entry[0] !== "month" && typeof entry[1] === "string"));
  const cookieStore = await cookies();
  const amountsHidden = amountsHiddenFromCookie(cookieStore.get(AMOUNT_VISIBILITY_COOKIE)?.value);
  const today = dateInTimezone(new Date(), timezone);
  // Market prices (#272) start with the first query and are never waited for.
  const marketStripPromise = loadMarketStrip({ today, timezone });
  const setupPromise = listTransactionSetup(owner.id);
  // Investment values (#107, #108): the current value of every investment account, read with the same formula as the line.
  const investmentStatesPromise = listInvestmentAccountStates(owner.id);
  // One rate read per render (#109 review M1). Estimated net worth (#68) converts only the included accounts' amounts, and
  // an investment gain's JPY reference needs the rate of every investment currency, excluded rows included. The Daily
  // allowance (#279) needs the currency of every bank and cash account, also one left out of net worth. All use this
  // single read, so a value, a total and a gain on one render never disagree on the rate. It waits only for the setup and
  // the investment states it depends on and runs alongside the other queries.
  const trackedRatesPromise = Promise.all([setupPromise, investmentStatesPromise]).then(([setup, investments]) => setup.ok ? loadTrackedAssetRates({
    currencyCodes: trackedCurrencyCodes(setup.value.accounts, investments.ok ? investments.value.map((state) => state.currencyCode) : []),
    today,
    timezone,
  }) : []);
  // Investment and gold gain (#109, #111): the costs start as soon as the investment states resolve, in parallel with the
  // rate read above (no extra round trip). The cost is read at the as-of instant that the value read returned, and a foreign
  // gain's JPY reference uses the rate from the one read above (#108).
  const accountCostsPromise = investmentStatesPromise.then((result) => result.ok ? readAccountCosts(owner.id, result.value) : null);
  const investmentGainsPromise = Promise.all([investmentStatesPromise, accountCostsPromise, trackedRatesPromise]).then(([result, costs, rates]) => result.ok && costs !== null
    ? investmentGainsFor(result.value, costs, rates)
    : null);
  // The Estimated net worth line (#70, #108) reads one owner-scoped daily history for 90 days; 7D and 30D are sliced from it.
  const trackedHistoryPromise = loadNetWorthDailyBalances(today);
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
  // The Daily allowance card (#279) is for the current period only; it also stands, with its message, when no period could be read.
  const showsAllowance = currentPeriod === null || selectedKey === currentPeriod.periodKey;
  const periodDataPromise = selectedPeriod === null
    ? Promise.resolve(null)
    : Promise.all([
      listMonthlyDashboardTotals(owner.id, selectedPeriod.periodKey, 6),
      listMonthlyDailyCashFlow(owner.id, selectedPeriod),
      listMonthlyCategoryRollup(owner.id, selectedPeriod.periodKey),
      // The overall budget, for the Daily allowance card only.
      showsAllowance ? getMonthlyBudget(owner.id, selectedPeriod.periodKey) : Promise.resolve(null),
      // The expenses dated later in the period, for the same card (#282, #296).
      showsAllowance ? listLaterExpenses(owner.id, today, selectedPeriod.endOn) : Promise.resolve(null),
      // The accounts ticked for Available balance, for the same card (#296).
      showsAllowance ? listAllowanceChoices(owner.id) : Promise.resolve(null),
    ]);
  // The rates of the later expenses (#296): only the currencies the tracked read does not cover already, so usually none and no
  // call at all. Only the setup, the investment states and the period reads are waited for; no other figure waits for it.
  const laterRatesPromise = Promise.all([setupPromise, investmentStatesPromise, periodDataPromise]).then(([setup, investments, data]) => {
    const laterResult = data?.[4] ?? null;
    if (laterResult === null || !laterResult.ok) return [];
    const tracked = new Set(setup.ok ? trackedCurrencyCodes(setup.value.accounts, investments.ok ? investments.value.map((state) => state.currencyCode) : []) : []);
    const missing = [...new Set(laterResult.value.map((expense) => expense.currencyCode))].filter((code) => code !== "JPY" && !tracked.has(code));
    return missing.length === 0 ? [] : loadTrackedAssetRates({ currencyCodes: missing, today, timezone });
  });
  // Gold summaries (#110): only the grams held and the entry count of each gold account, never its entries.
  const goldSummariesPromise = listGoldAccountSummaries(owner.id, today);
  // The earliest period the control can reach (#196): the period of the owner's earliest transaction.
  const earliestPromise = currentPeriod === null ? Promise.resolve(null) : listEarliestPeriodKey(owner.id, currentPeriod);
  // The owner's period start day, for the period control's note (#196). One small read, in the same parallel batch.
  const settingsPromise = getReportingPeriodSettings(owner.id);
  const [periodData, setupResult, historyResult, trackedRates, trackedHistory, investmentResult, investmentGains, goldSummariesResult, earliestResult, periodSettingsResult, categoriesResult, categorySetUp, laterRates] = await Promise.all([
    periodDataPromise,
    setupPromise,
    // Recent activity stops at today (#231): a future-dated transaction joins it on its date.
    listTransactions(owner.id, { ...RECENT_ACTIVITY_FILTERS, occurredThrough: today }, 1),
    trackedRatesPromise,
    trackedHistoryPromise,
    investmentStatesPromise,
    investmentGainsPromise,
    goldSummariesPromise,
    earliestPromise,
    settingsPromise,
    // The category icons and parents for the Recent activity tiles (#195, P-016). A failed read falls back to name-based icons.
    listCategoryDisplay(owner.id),
    // Whether the two-layer category setup has run (#201): the Dashboard shows parents with links, else the flat cards.
    isCategorySetUp(owner.id),
    laterRatesPromise,
  ]);
  const totalsResult = periodData?.[0] ?? null;
  const dailyResult = periodData?.[1] ?? null;
  const categoryResult = periodData?.[2] ?? null;
  const monthlyBudgetResult = periodData?.[3] ?? null;
  const laterExpensesResult = periodData?.[4] ?? null;
  const allowanceChoicesResult = periodData?.[5] ?? null;

  const investmentStates = investmentResult.ok ? investmentResult.value : null;
  // A failed investment read is passed on, not skipped: the total is then unavailable instead of leaving investments out.
  // A failed summary read leaves each gold note at "no price yet", never "no entries yet" (#110 review item 6).
  const goldSummaries = goldSummariesResult.ok ? goldSummariesResult.value : null;
  // The same view the Accounts list builds (#135): one shared rule for the total, notes and per-account conversions.
  const trackedAssets = setupResult.ok
    ? buildNetWorthView({ accounts: setupResult.value.accounts, investmentStates, goldSummaries, rates: trackedRates, today })
    : null;
  // Accounts the card total leaves out are left out of the line too, so the line's last day agrees with the total.
  const trackedExcludedIds = trackedAssets === null ? [] : trackedAssets.accounts.filter((account) => account.status !== "converted").map((account) => account.id);
  const trackedLines = trackedHistory === null ? null : TRACKED_ASSET_LINE_WINDOWS.map((days) => buildTrackedAssetLine({
    rows: trackedHistory,
    rates: trackedRates,
    today,
    days,
    excludedAccountIds: trackedExcludedIds,
  }));

  const dailyAllowance: DailyAllowance | null = !showsAllowance ? null : selectedPeriod === null ? { kind: "unavailable" } : dailyAllowanceFromReads({
    period: selectedPeriod,
    today,
    monthlyBudget: monthlyBudgetResult,
    totals: totalsResult !== null && totalsResult.ok ? totalsResult.value : null,
    rollup: categoryResult !== null && categoryResult.ok ? categoryResult.value : null,
    categories: setupResult.ok ? setupResult.value.categories : null,
    accounts: setupResult.ok ? setupResult.value.accounts : null,
    rates: [...trackedRates, ...laterRates],
    ticked: allowanceChoicesResult !== null && allowanceChoicesResult.ok ? allowanceChoicesResult.value.ticked : null,
    laterExpenses: laterExpensesResult !== null && laterExpensesResult.ok ? laterExpensesResult.value : null,
  });
  // The accounts the card's Edit panel lists (#296): only when the card is ready and its two reads worked.
  const allowanceAccounts = dailyAllowance?.kind === "ready" && setupResult.ok && allowanceChoicesResult !== null && allowanceChoicesResult.ok
    ? allowanceAccountRows(setupResult.value.accounts, allowanceChoicesResult.value.ticked, allowanceChoicesResult.value.appearances)
    : null;

  // Names of unresolved currencies are only needed when the period has an unresolved conversion.
  const periodHasUnresolved = selectedPeriod !== null && totalsResult !== null && totalsResult.ok
    && totalsResult.value.some((row) => row.monthStart === selectedPeriod.periodKey && row.unresolvedTransactionCount > 0);
  const unresolvedResult = periodHasUnresolved && selectedPeriod !== null ? await listUnresolvedMonthlyCurrencies(owner.id, selectedPeriod) : null;
  const unresolvedCurrencies = unresolvedResult === null ? [] : unresolvedResult.ok ? unresolvedResult.value : null;

  // Prices that arrived while the queries ran go into the page itself; otherwise the strip streams in after it.
  const marketStrip = await Promise.race([marketStripPromise, Promise.resolve(null)]) ?? marketStripPromise;
  // Period selection scopes monthly reports; this setup lookup returns the latest account projections.
  return <DashboardView
    accounts={setupResult.ok ? setupResult.value.accounts : null}
    investments={investmentStates}
    investmentGains={investmentGains}
    trackedAssets={trackedAssets}
    dailyAllowance={dailyAllowance}
    allowanceAccounts={allowanceAccounts}
    trackedLines={trackedLines}
    categoryRows={categoryResult !== null && categoryResult.ok ? categoryResult.value : null}
    currentPeriodKey={currentPeriod?.periodKey ?? null}
    amountsHidden={amountsHidden}
    email={owner.email}
    period={selectedPeriod}
    earliestKey={earliestResult !== null && earliestResult.ok ? earliestResult.value : null}
    periodStartDay={periodSettingsResult.ok ? periodSettingsResult.value.startDay : null}
    keptParams={keptParams}
    monthlyTotals={totalsResult !== null && totalsResult.ok ? totalsResult.value : null}
    dailyCashFlow={dailyResult !== null && dailyResult.ok ? dailyResult.value : null}
    unresolvedCurrencies={unresolvedCurrencies}
    recentFxToday={tokyoDateToday()}
    today={today}
    recentTransactions={historyResult.ok ? historyResult.value.rows : null}
    recentCategories={categoriesResult.ok ? categoriesResult.value : new Map<string, ListCategory>()}
    timezone={timezone}
    marketStrip={marketStrip}
    twoLayer={categorySetUp === true}
  />;
}
