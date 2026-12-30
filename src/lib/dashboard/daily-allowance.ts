import { formatMoney } from "../accounts/money.ts";
import { periodBudgetLeft, type BudgetLeft } from "../categories/figures.ts";
import { periodExpenseSpend, periodSummaryEntries, treeCategoriesOf } from "../categories/period-spend.ts";
import type { MonthlyCategoryRollupRow } from "../categories/rollup.ts";
import { convertTrackedAssets, daysBetween, type TrackedAssetRateInput } from "../tracked-assets/conversion.ts";
import { activityDateLabel } from "./presentation.ts";
import type { ReportingPeriod } from "./reporting-period.ts";
import type { MonthlyDashboardTotal } from "./repository.ts";

// The Daily allowance card (#279): the smaller of the budget left and the bank and cash balance, divided by the days left
// in the current period. Pure, whole yen in bigint. An amount with a missing rate is only a limit (a bound), and the figure
// says which side it is on; a plain figure or a warning colour appears only when it is certain.

const ZERO = BigInt(0);

export type AllowanceBound = "exact" | "at_least" | "at_most";
export type AllowanceTone = "default" | "apricot" | "rose";

type AllowanceAccount = {
  id: string;
  name: string;
  accountKind: "bank" | "cash" | "investment" | "gold";
  currencyCode: string;
  balance: string | null;
  status: "active" | "archived";
};

// Every active bank and cash account counts, also one left out of net worth.
export function isAllowanceAccount<T extends Pick<AllowanceAccount, "accountKind" | "status">>(account: T): account is T & { accountKind: "bank" | "cash" } {
  return account.status === "active" && (account.accountKind === "bank" || account.accountKind === "cash");
}

export type AvailableBalance = {
  accountCount: number;
  convertedCount: number;
  // The sum of the converted accounts.
  jpy: bigint;
  // Where the real balance lies against jpy. "unclear": it could be on either side.
  bound: AllowanceBound | "unclear";
  excluded: { currencyCode: string; nativeAmount: string }[];
  unavailableCount: number;
  staleRates: { currencyCode: string; effectiveOn: string }[];
};

// Converted by the Estimated net worth rule: the same rates, rounding and stale limit.
export function availableBalance(accounts: readonly AllowanceAccount[], rates: readonly TrackedAssetRateInput[], today: string): AvailableBalance {
  const view = convertTrackedAssets({
    accounts: accounts.filter(isAllowanceAccount).map((account) => ({
      id: account.id,
      name: account.name,
      accountKind: account.accountKind,
      currencyCode: account.currencyCode,
      balance: account.balance,
      status: account.status,
      includeInAssets: true,
    })),
    rates,
    today,
  });
  // An empty wallet without a rate changes nothing, so it is not missing.
  const excluded = view.exclusions
    .filter((exclusion) => /[1-9]/.test(exclusion.nativeAmount))
    .map(({ currencyCode, nativeAmount }) => ({ currencyCode, nativeAmount }));
  const above = excluded.some((exclusion) => !exclusion.nativeAmount.startsWith("-"));
  const below = excluded.some((exclusion) => exclusion.nativeAmount.startsWith("-"));
  return {
    accountCount: view.total.includedCount,
    convertedCount: view.total.convertedCount,
    jpy: BigInt(view.total.jpyValue ?? "0"),
    bound: view.unavailableBalanceCount > 0 || (above && below) ? "unclear" : above ? "at_least" : below ? "at_most" : "exact",
    excluded,
    unavailableCount: view.unavailableBalanceCount,
    staleRates: view.rates.filter((rate) => rate.stale).map(({ currencyCode, effectiveOn }) => ({ currencyCode, effectiveOn })),
  };
}

// Whole yen, always down: −93,333.33 becomes −93,334, so the figure never looks better than it is.
export function perDayDown(total: bigint, days: number): bigint {
  const divisor = BigInt(days);
  const quotient = total / divisor;
  return total < ZERO && total % divisor !== ZERO ? quotient - BigInt(1) : quotient;
}

type Basis = { bound: AllowanceBound; use: "budget" | "balance" };

// Which amount is divided and what may be claimed. Null: nothing can be claimed. The real figure is never above the budget
// left, so with a budget there is always at least an upper limit.
export function allowanceBasis(budget: Extract<BudgetLeft, { jpy: bigint }> | null, balance: AvailableBalance): Basis | null {
  // Nothing converted is not a known zero, unless every account is empty.
  const known = balance.convertedCount > 0 || balance.bound === "exact";
  if (budget === null) {
    if (!known || balance.bound === "unclear") return null;
    if (balance.bound === "at_least" && balance.jpy <= ZERO) return null;
    return { bound: balance.bound, use: "balance" };
  }
  if (balance.bound === "unclear") return { bound: "at_most", use: "budget" };
  if (balance.bound === "at_least") {
    if (budget.kind === "at_most") return { bound: "at_most", use: "budget" };
    if (balance.jpy >= budget.jpy) return { bound: "exact", use: "budget" };
    return balance.jpy > ZERO ? { bound: "at_least", use: "balance" } : { bound: "at_most", use: "budget" };
  }
  const exact = budget.kind === "exact" && balance.bound === "exact";
  return { bound: exact ? "exact" : "at_most", use: balance.jpy < budget.jpy ? "balance" : "budget" };
}

// The words around one amount, so the amount can be hidden on its own.
export type AllowanceWarning = { tone: "apricot" | "rose"; before: string; amount: string | null; after: string };

export type DailyAllowance =
  | { kind: "unavailable" }
  | { kind: "no_account"; daysLeft: number }
  | {
    kind: "ready";
    daysLeft: number;
    // Null when nothing can be claimed; missing then says why.
    figure: { bound: AllowanceBound; amount: string; tone: AllowanceTone } | null;
    missing: string;
    warning: AllowanceWarning | null;
    // Null when no budget is set.
    budget: { used: boolean; bound: AllowanceBound; amount: string; uncountedExpenses: number } | null;
    // amount is null when there is nothing to state; missing then says why.
    balance: { used: boolean; bound: AllowanceBound; amount: string | null; excluded: string[]; unavailableCount: number; stale: string[] };
    // The expenses dated later in the period, one amount per currency (#282). They are in no other field. Null: the read failed.
    laterExpenses: readonly string[] | null;
  };

function yen(amount: bigint): string {
  return formatMoney(amount.toString(), "JPY");
}

function warningFor(tone: AllowanceTone, budget: Extract<BudgetLeft, { jpy: bigint }> | null, balance: AvailableBalance): AllowanceWarning | null {
  if (tone === "default") return null;
  if (tone === "apricot") return { tone, before: "Balance is less than budget left, based on recorded balances", amount: null, after: "" };
  const belowZero = balance.jpy < ZERO && (balance.bound === "exact" || balance.bound === "at_most");
  if (budget !== null && budget.jpy < ZERO) {
    return {
      tone,
      before: budget.kind === "at_most" ? "Over budget by at least " : "Over budget by ",
      amount: yen(-budget.jpy),
      after: belowZero ? ", and balance is below zero" : "",
    };
  }
  return { tone, before: "Balance is below zero, based on recorded balances", amount: null, after: "" };
}

export function dailyAllowance(input: { budget: BudgetLeft; balance: AvailableBalance; today: string; endOn: string; laterExpenses: readonly string[] | null }): DailyAllowance {
  const { balance, today } = input;
  // The period's end is inclusive and today counts, so the last day has 1 day left.
  const daysLeft = daysBetween(today, input.endOn) + 1;
  if (input.budget.kind === "unavailable" || daysLeft < 1) return { kind: "unavailable" };
  if (balance.accountCount === 0) return { kind: "no_account", daysLeft };

  const budget = input.budget.kind === "none" ? null : input.budget;
  const basis = allowanceBasis(budget, balance);
  const total = basis === null ? null : basis.use === "budget" && budget !== null ? budget.jpy : balance.jpy;
  // A colour needs certainty: a lower limit proves no warning, and an uncertain budget cannot show that the balance is less.
  const tone: AllowanceTone = basis === null || total === null || basis.bound === "at_least" ? "default"
    : total < ZERO ? "rose"
      : basis.use === "balance" && budget !== null && budget.kind === "exact" ? "apricot" : "default";
  const stated = balance.bound !== "unclear" && (balance.convertedCount > 0 || balance.bound === "exact");
  return {
    kind: "ready",
    daysLeft,
    figure: basis === null || total === null ? null : { bound: basis.bound, amount: yen(perDayDown(total, daysLeft)), tone },
    missing: balance.excluded.length > 0 ? "Rate missing" : "Balance unavailable",
    warning: warningFor(tone, budget, balance),
    budget: budget === null ? null : {
      used: basis?.use === "budget",
      bound: budget.kind,
      amount: yen(budget.jpy),
      uncountedExpenses: budget.kind === "at_most" ? budget.missing : 0,
    },
    balance: {
      used: basis?.use === "balance",
      bound: balance.bound === "unclear" ? "exact" : balance.bound,
      amount: stated ? yen(balance.jpy) : null,
      excluded: balance.excluded.map((exclusion) => formatMoney(exclusion.nativeAmount, exclusion.currencyCode)),
      unavailableCount: balance.unavailableCount,
      stale: balance.staleRates.map((rate) => `${rate.currencyCode} ${activityDateLabel(rate.effectiveOn, today)} (stale rate)`),
    },
    laterExpenses: input.laterExpenses,
  };
}

// From the Dashboard's reads for the current period; null is a read that failed. A failure here is this card's own message
// and never the page's.
export function dailyAllowanceFromReads(input: {
  period: ReportingPeriod;
  today: string;
  // The overall monthly budget in effect: ok with null when none is set.
  monthlyBudget: { ok: true; value: { limitJpy: string } | null } | { ok: false } | null;
  totals: MonthlyDashboardTotal[] | null;
  rollup: MonthlyCategoryRollupRow[] | null;
  categories: Parameters<typeof treeCategoriesOf>[0] | null;
  accounts: readonly AllowanceAccount[] | null;
  rates: readonly TrackedAssetRateInput[];
  laterExpenses: readonly string[] | null;
}): DailyAllowance {
  const { accounts, categories, monthlyBudget, period, rollup, today } = input;
  if (accounts === null || categories === null || rollup === null || monthlyBudget === null || !monthlyBudget.ok) return { kind: "unavailable" };
  try {
    return dailyAllowance({
      budget: periodBudgetLeft({
        monthlyLimitJpy: monthlyBudget.value?.limitJpy ?? null,
        expense: periodExpenseSpend(input.totals, period.periodKey),
        entries: periodSummaryEntries(treeCategoriesOf(categories), rollup),
      }),
      balance: availableBalance(accounts, input.rates, today),
      today,
      endOn: period.endOn,
      laterExpenses: input.laterExpenses,
    });
  } catch {
    return { kind: "unavailable" };
  }
}
