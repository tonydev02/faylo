import { formatMoney } from "../accounts/money.ts";
import { budgetCoverage, periodExpenseSpend, periodSummaryEntries, treeCategoriesOf } from "../categories/period-spend.ts";
import { periodBudgetLeft, type BudgetLeft } from "../categories/figures.ts";
import type { MonthlyCategoryRollupRow } from "../categories/rollup.ts";
import { subtractMoney } from "../money.ts";
import { multiplyDecimalAndRoundToInteger } from "../transactions/fx-decimal.ts";
import { convertTrackedAssets, daysBetween, isRateStale, type TrackedAssetRateInput } from "../tracked-assets/conversion.ts";
import { laterExpenseAmounts, type LaterAmount, type LaterExpense } from "./later-expenses.ts";
import { activityDateLabel } from "./presentation.ts";
import type { ReportingPeriod } from "./reporting-period.ts";
import type { MonthlyDashboardTotal } from "./repository.ts";

// The Daily allowance card (#279): the smaller of the budget left and the bank and cash balance, divided by the days left
// in the current period. Pure, whole yen in bigint. An amount with a missing rate is only a limit (a bound), and the figure
// says which side it is on; a plain figure or a warning colour appears only when it is certain.
// #296: the accounts the owner ticks for the balance, and the expenses dated later in the period, are set aside from the card
// at once: they lower the budget left and the balance here, before their date.

const ZERO = BigInt(0);
const NO_TICKS: ReadonlySet<string> = new Set();

export type AllowanceBound = "exact" | "at_least" | "at_most";
export type AllowanceTone = "default" | "apricot" | "rose";

export type AllowanceAccount = {
  id: string;
  name: string;
  accountKind: "bank" | "cash" | "investment" | "gold";
  currencyCode: string;
  balance: string | null;
  status: "active" | "archived";
};

type Budget = Extract<BudgetLeft, { jpy: bigint }>;

// Every active bank and cash account counts, also one left out of net worth.
export function isAllowanceAccount<T extends Pick<AllowanceAccount, "accountKind" | "status">>(account: T): account is T & { accountKind: "bank" | "cash" } {
  return account.status === "active" && (account.accountKind === "bank" || account.accountKind === "cash");
}

// The accounts the balance counts (#296). The ticked active bank and cash accounts count when there are any; the ticks on
// archived or other accounts do not count, and with none left every active bank and cash account counts again (fellBack).
export function chooseAllowanceAccounts<T extends Pick<AllowanceAccount, "id" | "accountKind" | "status">>(
  accounts: readonly T[],
  ticked: ReadonlySet<string>,
): { accounts: T[]; pickedCount: number | null; fellBack: boolean } {
  const active = accounts.filter(isAllowanceAccount);
  const picked = active.filter((account) => ticked.has(account.id));
  if (picked.length > 0) return { accounts: picked, pickedCount: picked.length, fellBack: false };
  return { accounts: active, pickedCount: null, fellBack: ticked.size > 0 };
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
export function allowanceBasis(budget: Budget | null, balance: AvailableBalance): Basis | null {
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

// The expenses dated later in the period (#282, #296), set aside from the card at once. "none": no later expense lowers the
// card. "failed": the read failed, so nothing is set aside and the figures are upper limits.
export type LaterExpensesSetAside =
  | { kind: "none" }
  | { kind: "failed" }
  | { kind: "set_aside"; total: LaterAmount[]; fromBalance: "all" | "none" | LaterAmount[] };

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
    // Null when no budget is set. The budget left is the one after the later expenses that lower it.
    budget: { used: boolean; bound: AllowanceBound; amount: string; uncountedExpenses: number; stale: string[] } | null;
    // amount is null when there is nothing to state; missing then says why. pickedCount is null when no account is ticked, or
    // when the ticks could not be used and every active account counts (fellBack).
    balance: {
      used: boolean;
      bound: AllowanceBound;
      amount: string | null;
      excluded: string[];
      unavailableCount: number;
      stale: string[];
      pickedCount: number | null;
      fellBack: boolean;
    };
    laterExpenses: LaterExpensesSetAside;
  };

function yen(amount: bigint): string {
  return formatMoney(amount.toString(), "JPY");
}

// The rate of one expense's currency: yen is always 1. Null when no rate is known.
function rateFor(currencyCode: string, rates: readonly TrackedAssetRateInput[]): string | null {
  if (currencyCode === "JPY") return "1";
  return rates.find((rate) => rate.currencyCode === currencyCode)?.rate ?? null;
}

function staleText(rate: { currencyCode: string; effectiveOn: string }, today: string): string {
  return `${rate.currencyCode} ${activityDateLabel(rate.effectiveOn, today)} (stale rate)`;
}

// The counted accounts after the later expenses paid from them, each in its own currency, before conversion. A null balance
// stays null. An expense from an account that is not counted does not touch the balance.
function balancesAfterLater(accounts: readonly AllowanceAccount[], later: readonly LaterExpense[]): AllowanceAccount[] {
  return accounts.map((account) => {
    if (account.balance === null) return account;
    let balance = account.balance;
    for (const expense of later) {
      if (expense.accountId === account.id) balance = subtractMoney(balance, expense.amount, account.currencyCode);
    }
    return { ...account, balance };
  });
}

// The budget left after the later expenses that lower it, each converted to yen on its own. One without a rate is not taken
// off; it is counted as missing, so the budget is then only an upper limit.
function budgetAfterLater(budget: Budget, later: readonly LaterExpense[], rates: readonly TrackedAssetRateInput[], lowersBudget: (categoryId: string | null) => boolean): Budget {
  let jpy = budget.jpy;
  let missing = budget.kind === "at_most" ? budget.missing : 0;
  for (const expense of later) {
    if (!lowersBudget(expense.categoryId)) continue;
    const rate = rateFor(expense.currencyCode, rates);
    if (rate === null) {
      missing += 1;
      continue;
    }
    jpy -= BigInt(multiplyDecimalAndRoundToInteger(expense.amount, rate));
  }
  return budget.kind === "at_most" || missing > 0 ? { kind: "at_most", jpy, missing } : { kind: "exact", jpy };
}

// When the later expenses could not be read, nothing is subtracted, so every figure that depends on them is an upper limit.
function budgetWithoutLater(budget: Budget): Budget {
  return budget.kind === "exact" ? { kind: "at_most", jpy: budget.jpy, missing: 0 } : budget;
}

function balanceWithoutLater(balance: AvailableBalance): AvailableBalance {
  if (balance.bound === "exact") return { ...balance, bound: "at_most" };
  if (balance.bound === "at_least") return { ...balance, bound: "unclear" };
  return balance;
}

// The later expenses that lower the card, and the part of them paid from a counted account with a balance (#296). An expense
// with no rate is not named: it is not yet known in yen.
function setAsideOf(
  later: readonly LaterExpense[],
  budget: Budget | null,
  balanceAccountIds: ReadonlySet<string>,
  rates: readonly TrackedAssetRateInput[],
  lowersBudget: (categoryId: string | null) => boolean,
): LaterExpensesSetAside {
  const fromBalance = (expense: LaterExpense) => expense.accountId !== null && balanceAccountIds.has(expense.accountId);
  const named = later.filter((expense) => rateFor(expense.currencyCode, rates) !== null
    && ((budget !== null && lowersBudget(expense.categoryId)) || fromBalance(expense)));
  if (named.length === 0) return { kind: "none" };
  const paidFromBalance = named.filter(fromBalance);
  return {
    kind: "set_aside",
    total: laterExpenseAmounts(named),
    fromBalance: paidFromBalance.length === named.length ? "all" : paidFromBalance.length === 0 ? "none" : laterExpenseAmounts(paidFromBalance),
  };
}

// Currencies whose rate is stale and that lower the budget, marked once each and not again when the balance already marks them.
function staleBudgetRates(
  later: readonly LaterExpense[],
  rates: readonly TrackedAssetRateInput[],
  lowersBudget: (categoryId: string | null) => boolean,
  balanceStale: readonly { currencyCode: string; effectiveOn: string }[],
  today: string,
): string[] {
  const marked = new Set(balanceStale.map((rate) => rate.currencyCode));
  const text: string[] = [];
  for (const expense of later) {
    if (!lowersBudget(expense.categoryId) || expense.currencyCode === "JPY" || marked.has(expense.currencyCode)) continue;
    const rate = rates.find((item) => item.currencyCode === expense.currencyCode);
    if (rate === undefined || !isRateStale(rate.effectiveOn, today)) continue;
    marked.add(expense.currencyCode);
    text.push(staleText(rate, today));
  }
  return text;
}

// The figure and its tone, from the budget left and the balance the figure is taken from.
function outcomeOf(budget: Budget | null, balance: AvailableBalance): { basis: Basis | null; total: bigint | null; tone: AllowanceTone } {
  const basis = allowanceBasis(budget, balance);
  const total = basis === null ? null : basis.use === "budget" && budget !== null ? budget.jpy : balance.jpy;
  // A colour needs certainty: a lower limit proves no warning, and an uncertain budget cannot show that the balance is less.
  const tone: AllowanceTone = basis === null || total === null || basis.bound === "at_least" ? "default"
    : total < ZERO ? "rose"
      : basis.use === "balance" && budget !== null && budget.kind === "exact" ? "apricot" : "default";
  return { basis, total, tone };
}

// The warning compares the figures before and after the later expenses. The words say "after expenses later this period" only
// when a later expense is what changed the answer.
function warningFor(
  tone: AllowanceTone,
  before: { budget: Budget | null; balance: AvailableBalance },
  after: { budget: Budget | null; balance: AvailableBalance },
): AllowanceWarning | null {
  if (tone === "default") return null;
  if (tone === "apricot") {
    const laterCaused = before.budget !== null && before.balance.jpy >= before.budget.jpy;
    return {
      tone,
      before: laterCaused ? "Balance is less than budget left after expenses later this period" : "Balance is less than budget left, based on recorded balances",
      amount: null,
      after: "",
    };
  }
  const { budget, balance } = after;
  if (budget !== null && budget.jpy < ZERO) {
    const belowZero = balance.jpy < ZERO && (balance.bound === "exact" || balance.bound === "at_most");
    // The tail says the over-budget state is new; a budget that was already over before says nothing more.
    const tail = before.budget !== null && before.budget.jpy >= ZERO ? " after expenses later this period" : "";
    return {
      tone,
      before: budget.kind === "at_most" ? "Over budget by at least " : "Over budget by ",
      amount: yen(-budget.jpy),
      after: `${belowZero ? ", and balance is below zero" : ""}${tail}`,
    };
  }
  return {
    tone,
    before: before.balance.jpy >= ZERO ? "Balance is below zero after expenses later this period" : "Balance is below zero, based on recorded balances",
    amount: null,
    after: "",
  };
}

// The card. laterExpenses: the later expenses of the period; null when their read failed. ticked: the accounts the owner
// ticked for the balance, archived ones included (#296).
export function dailyAllowance(input: {
  budget: BudgetLeft;
  accounts: readonly AllowanceAccount[];
  ticked?: ReadonlySet<string>;
  rates: readonly TrackedAssetRateInput[];
  today: string;
  endOn: string;
  laterExpenses?: readonly LaterExpense[] | null;
  // Whether an expense in a category lowers the budget left. Default: every expense does.
  lowersBudget?: (categoryId: string | null) => boolean;
}): DailyAllowance {
  const { today } = input;
  // The period's end is inclusive and today counts, so the last day has 1 day left.
  const daysLeft = daysBetween(today, input.endOn) + 1;
  if (input.budget.kind === "unavailable" || daysLeft < 1) return { kind: "unavailable" };
  const chosen = chooseAllowanceAccounts(input.accounts, input.ticked ?? NO_TICKS);
  if (chosen.accounts.length === 0) return { kind: "no_account", daysLeft };

  const later = input.laterExpenses === undefined ? [] : input.laterExpenses;
  const lowersBudget = input.lowersBudget ?? (() => true);
  const budgetBefore: Budget | null = input.budget.kind === "none" ? null : input.budget;
  const balanceBefore = availableBalance(chosen.accounts, input.rates, today);
  const balanceAccountIds = new Set(chosen.accounts.filter((account) => account.balance !== null).map((account) => account.id));

  let budgetAfter: Budget | null;
  let balanceAfter: AvailableBalance;
  let setAside: LaterExpensesSetAside;
  if (later === null) {
    budgetAfter = budgetBefore === null ? null : budgetWithoutLater(budgetBefore);
    balanceAfter = balanceWithoutLater(balanceBefore);
    setAside = { kind: "failed" };
  } else {
    budgetAfter = budgetBefore === null ? null : budgetAfterLater(budgetBefore, later, input.rates, lowersBudget);
    balanceAfter = availableBalance(balancesAfterLater(chosen.accounts, later), input.rates, today);
    setAside = setAsideOf(later, budgetBefore, balanceAccountIds, input.rates, lowersBudget);
  }

  const { basis, total, tone } = outcomeOf(budgetAfter, balanceAfter);
  const stated = balanceAfter.bound !== "unclear" && (balanceAfter.convertedCount > 0 || balanceAfter.bound === "exact");
  return {
    kind: "ready",
    daysLeft,
    figure: basis === null || total === null ? null : { bound: basis.bound, amount: yen(perDayDown(total, daysLeft)), tone },
    missing: balanceAfter.excluded.length > 0 ? "Rate missing" : "Balance unavailable",
    warning: warningFor(tone, { budget: budgetBefore, balance: balanceBefore }, { budget: budgetAfter, balance: balanceAfter }),
    budget: budgetAfter === null ? null : {
      used: basis?.use === "budget",
      bound: budgetAfter.kind,
      amount: yen(budgetAfter.jpy),
      uncountedExpenses: budgetAfter.kind === "at_most" ? budgetAfter.missing : 0,
      stale: later === null ? [] : staleBudgetRates(later, input.rates, lowersBudget, balanceAfter.staleRates, today),
    },
    balance: {
      used: basis?.use === "balance",
      bound: balanceAfter.bound === "unclear" ? "exact" : balanceAfter.bound,
      amount: stated ? yen(balanceAfter.jpy) : null,
      excluded: balanceAfter.excluded.map((exclusion) => formatMoney(exclusion.nativeAmount, exclusion.currencyCode)),
      unavailableCount: balanceAfter.unavailableCount,
      stale: balanceAfter.staleRates.map((rate) => staleText(rate, today)),
      pickedCount: chosen.pickedCount,
      fellBack: chosen.fellBack,
    },
    laterExpenses: setAside,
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
  // The accounts the owner ticked for the balance (#296); null when that read failed.
  ticked: ReadonlySet<string> | null;
  // The expenses dated later in the period (#282); null when that read failed.
  laterExpenses: LaterExpense[] | null;
}): DailyAllowance {
  const { accounts, categories, monthlyBudget, period, rollup, ticked, today } = input;
  if (accounts === null || categories === null || rollup === null || ticked === null || monthlyBudget === null || !monthlyBudget.ok) return { kind: "unavailable" };
  try {
    const monthlyLimitJpy = monthlyBudget.value?.limitJpy ?? null;
    const tree = treeCategoriesOf(categories);
    return dailyAllowance({
      budget: periodBudgetLeft({
        monthlyLimitJpy,
        expense: periodExpenseSpend(input.totals, period.periodKey),
        entries: periodSummaryEntries(tree, rollup),
      }),
      accounts,
      ticked,
      rates: input.rates,
      today,
      endOn: period.endOn,
      laterExpenses: input.laterExpenses,
      lowersBudget: budgetCoverage({ monthlyLimitJpy, categories: tree, rollup }),
    });
  } catch {
    return { kind: "unavailable" };
  }
}
