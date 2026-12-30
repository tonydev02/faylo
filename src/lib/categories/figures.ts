import { formatMoney } from "../accounts/money.ts";
import { calculateBudgetProgress, sumByCurrency } from "../dashboard/presentation.ts";
import { healthCounts, healthLine, type HealthCounts } from "./health.ts";
import { usageBand, usageFillHundredths, usagePercentLabel, type UsageBand } from "./usage.ts";

// The Categories figures (#128): what a row, its drawer and the summary say. Pure functions over the reads the page
// already made (monthly_category_spending rows and the budget). Nothing here recalculates money; the arithmetic is
// whole yen in bigint, and the percentage is the truncated two-decimal share from usage.ts.

export type Tone = "default" | "green" | "red" | "amber" | "muted";
export type TextTone = { text: string; tone: Tone };

export type SpendInput = {
  budgetLimitJpy: string | null;
  // Category-level totals, repeated on each currency row by the database, so the first row is the category total.
  resolvedJpyTotal: string | null;
  resolvedTransactionCount: number;
  unresolvedTransactionCount: number;
  includedTransactionCount: number;
  // The category's native totals per currency (minor units as the database returns them, read by formatMoney).
  natives: { currencyCode: string; amount: string }[];
};

export type ExpenseFigures = {
  state: "unbudgeted" | "incomplete" | "zero_budget" | "within" | "over";
  spentText: string;
  spentNote: string | null;
  budget: string | null;
  // The drawer's amount line: the spent figure, then the budget after a slash ("¥21,000 / ¥25,000").
  drawerAmount: string;
  rateMissing: boolean;
  usage: { band: UsageBand; fillHundredths: number; percentLabel: string | null; valueText: string } | null;
  note: string | null;
  drawerLine: { band: UsageBand | null; fillHundredths: number; left: TextTone; right: TextTone } | null;
  drawerNote: string | null;
};

export type SummaryEntry = Omit<SpendInput, "natives"> & { archived: boolean };

export type SummaryCard = {
  label: string;
  value: string;
  tone: Tone;
  foot: string | null;
  footTone: Tone;
  bar: { fillHundredths: number; band: UsageBand; valueText: string } | null;
  // Coverage of the period's spending, under Total spent only (requirements M2).
  note: string | null;
  // The Remaining card's health legend (#155): the category counts behind its line. Null when no category has a budget.
  legend: HealthCounts | null;
};

// The period's coverage as the monthly reporting reads report it for expenses.
export type CoverageStatus = "fully_tracked" | "partial_account_coverage" | "insufficient_history";

// The label under Total spent. Full coverage has no note; the old expense summary used these same labels.
export function coverageNote(status: CoverageStatus | null): string | null {
  if (status === null || status === "fully_tracked") return null;
  return status === "partial_account_coverage" ? "Partial account coverage" : "Insufficient tracking history";
}

export type BudgetSummaryModel = { budget: SummaryCard; spent: SummaryCard; remaining: SummaryCard };

const ZERO = BigInt(0);

function yen(amount: bigint | string): string {
  return formatMoney(amount.toString(), "JPY");
}

function sumOf(amounts: (string | null)[]): bigint {
  return amounts.reduce<bigint>((total, amount) => total + BigInt(amount ?? "0"), ZERO);
}

function bandTone(band: UsageBand): Tone {
  if (band === "red") return "red";
  if (band === "amber") return "amber";
  if (band === "green") return "green";
  return "muted";
}

// The screen-reader value of a usage bar, for example "133.33% used, over by ¥4,000".
function usageValueText(spent: bigint, limit: bigint, percentLabel: string | null): string {
  if (limit === ZERO) return spent > ZERO ? `Over by ${yen(spent)} on zero budget` : "Zero budget";
  const tail = spent > limit ? `over by ${yen(spent - limit)}` : `${yen(limit - spent)} remaining`;
  return `${percentLabel ?? "0.00"}% used, ${tail}`;
}

// Native amounts beside the spent figure. Converted yen is marked "incl."; amounts that have not converted say so.
// The database does not split unresolved counts by currency, so with two or more foreign currencies the count is given.
function nativeNote(natives: SpendInput["natives"], unresolved: number): string | null {
  const foreign = natives.filter((native) => native.currencyCode !== "JPY");
  if (foreign.length === 0) return null;
  const parts = natives.map((native) => ({
    text: native.currencyCode === "JPY" ? yen(native.amount) : formatMoney(native.amount, native.currencyCode),
    foreign: native.currencyCode !== "JPY",
  }));
  if (unresolved === 0) return `incl. ${parts.map((part) => part.text).join(" · ")}`;
  if (foreign.length === 1) return parts.map((part) => (part.foreign ? `${part.text} not converted` : part.text)).join(" · ");
  return `${parts.map((part) => part.text).join(" · ")} · ${unresolved} not converted`;
}

export function expenseFigures(input: SpendInput): ExpenseFigures {
  const resolved = BigInt(input.resolvedJpyTotal ?? "0");
  const unresolved = input.unresolvedTransactionCount;
  const rateMissing = unresolved > 0;
  // Nothing converted is "Rate missing", never "At least ¥0".
  const spentText = rateMissing ? (resolved === ZERO ? "Rate missing" : `At least ${yen(resolved)}`) : yen(resolved);
  const spentNote = nativeNote(input.natives, unresolved);
  const budget = input.budgetLimitJpy;
  const common = { spentText, spentNote, budget, rateMissing };

  if (budget === null) {
    return {
      ...common,
      state: "unbudgeted",
      drawerAmount: spentText,
      usage: null,
      note: null,
      drawerLine: null,
      drawerNote: "No budget this month",
    };
  }
  const drawerAmount = `${spentText} / ${yen(budget)}`;

  if (rateMissing) {
    return {
      ...common,
      state: "incomplete",
      drawerAmount,
      usage: null,
      note: "Rate missing · no %",
      drawerLine: {
        band: null,
        fillHundredths: 0,
        left: { text: "Rate missing", tone: "amber" },
        right: { text: "No % or remaining shown", tone: "muted" },
      },
      drawerNote: null,
    };
  }

  const progress = calculateBudgetProgress({
    limitJpy: budget,
    resolvedJpyTotal: input.resolvedJpyTotal,
    resolvedTransactionCount: input.resolvedTransactionCount,
    unresolvedTransactionCount: unresolved,
    includedTransactionCount: input.includedTransactionCount,
  });
  if (progress.status !== "complete" && progress.status !== "zero_limit") {
    return {
      ...common,
      state: "incomplete",
      drawerAmount,
      usage: null,
      note: "Budget progress incomplete",
      drawerLine: null,
      drawerNote: "Budget progress is incomplete. No percentage or remaining amount is shown.",
    };
  }

  const spent = BigInt(progress.spentJpy);
  const limit = BigInt(progress.limitJpy);
  const band = usageBand(spent, limit);
  const fillHundredths = usageFillHundredths(spent, limit);

  if (limit === ZERO) {
    const over = spent > ZERO;
    return {
      ...common,
      state: "zero_budget",
      drawerAmount,
      usage: { band, fillHundredths, percentLabel: null, valueText: usageValueText(spent, limit, null) },
      note: over ? `Over by ${yen(spent)}` : "Zero budget",
      drawerLine: {
        band,
        fillHundredths,
        left: { text: "— used", tone: "muted" },
        right: over ? { text: `Over by ${yen(spent)}`, tone: "red" } : { text: "Zero budget", tone: "muted" },
      },
      drawerNote: null,
    };
  }

  const percentLabel = usagePercentLabel(spent, limit);
  const over = spent > limit;
  return {
    ...common,
    state: over ? "over" : "within",
    drawerAmount,
    usage: { band, fillHundredths, percentLabel, valueText: usageValueText(spent, limit, percentLabel) },
    note: over ? `Over by ${yen(spent - limit)}` : null,
    drawerLine: {
      band,
      fillHundredths,
      left: { text: `${percentLabel ?? "0.00"}% used`, tone: bandTone(band) },
      right: over
        ? { text: `Over by ${yen(spent - limit)}`, tone: "red" }
        : { text: `${yen(limit - spent)} remaining`, tone: "default" },
    },
    drawerNote: null,
  };
}

// The foot under Remaining: spending outside budgets is a sum of the resolved yen the page already reads.
export function outsideBudgetsFoot(rows: { resolvedJpyTotal: string | null; unresolvedTransactionCount: number }[]): TextTone | null {
  if (rows.length === 0) return null;
  const resolved = sumOf(rows.map((row) => row.resolvedJpyTotal));
  const missing = rows.filter((row) => row.unresolvedTransactionCount > 0).length;
  if (missing === 0) return resolved === ZERO ? null : { text: `${yen(resolved)} outside budgets`, tone: "default" };
  if (resolved === ZERO) return { text: "Rate missing outside budgets", tone: "amber" };
  return { text: `At least ${yen(resolved)} outside budgets · rate missing`, tone: "amber" };
}

function card(label: string, value: string, options: Partial<Omit<SummaryCard, "label" | "value">> = {}): SummaryCard {
  return { label, value, tone: "default", foot: null, footTone: "default", bar: null, note: null, legend: null, ...options };
}

// The Remaining card's line and legend (#155). The line replaces the card's foot and carries the outside-budgets figure
// after a middle dot when there is one. With no budgeted category there is no line or legend, and the card keeps its foot.
function withHealth(remaining: SummaryCard, health: HealthCounts, remainingOver: boolean, outside: TextTone | null): SummaryCard {
  const line = healthLine(health, remainingOver);
  if (line === null) return remaining;
  return {
    ...remaining,
    foot: outside ? `${line} · ${outside.text}` : line,
    footTone: outside?.tone === "amber" ? "amber" : "default",
    legend: health,
  };
}

// What a period's budget leaves (#279). The Remaining card here and the Dashboard's Daily allowance card both take it from
// these functions, so the two pages cannot disagree. jpy is negative when over budget. "at_most": some expenses have no
// rate yet, so the real amount is lower. "unavailable": the spending counts do not add up, so nothing can be said.
export type BudgetLeft =
  | { kind: "none" }
  | { kind: "exact"; jpy: bigint }
  | { kind: "at_most"; jpy: bigint; missing: number }
  | { kind: "unavailable" };

type BudgetSpend = Omit<SpendInput, "budgetLimitJpy" | "natives">;

export function budgetLeft(limitJpy: string, spend: BudgetSpend): Exclude<BudgetLeft, { kind: "none" }> {
  const progress = calculateBudgetProgress({
    limitJpy,
    resolvedJpyTotal: spend.resolvedJpyTotal,
    resolvedTransactionCount: spend.resolvedTransactionCount,
    unresolvedTransactionCount: spend.unresolvedTransactionCount,
    includedTransactionCount: spend.includedTransactionCount,
  });
  if (progress.status === "complete" || progress.status === "zero_limit") return { kind: "exact", jpy: BigInt(progress.remainingJpy) };
  if (progress.status !== "incomplete" || progress.unresolvedCount === 0) return { kind: "unavailable" };
  return { kind: "at_most", jpy: BigInt(limitJpy) - BigInt(progress.resolvedJpyTotal ?? "0"), missing: progress.unresolvedCount };
}

// Without a monthly budget (#145): the budgeted categories' limits minus their spending. Other spending does not count.
export function categoryBudgetsLeft(entries: SummaryEntry[]): BudgetLeft {
  let jpy = ZERO;
  let missing = 0;
  let budgeted = 0;
  for (const entry of entries) {
    if (entry.budgetLimitJpy === null) continue;
    const left = budgetLeft(entry.budgetLimitJpy, entry);
    if (left.kind === "unavailable") return left;
    budgeted += 1;
    jpy += left.jpy;
    if (left.kind === "at_most") missing += left.missing;
  }
  if (budgeted === 0) return { kind: "none" };
  return missing > 0 ? { kind: "at_most", jpy, missing } : { kind: "exact", jpy };
}

// The rule the summary follows: a monthly budget covers every expense; without one the category budgets decide.
export function periodBudgetLeft(input: { monthlyLimitJpy: string | null; expense: PeriodSpend | null; entries: SummaryEntry[] }): BudgetLeft {
  if (input.monthlyLimitJpy === null) return categoryBudgetsLeft(input.entries);
  return input.expense === null ? { kind: "unavailable" } : budgetLeft(input.monthlyLimitJpy, input.expense);
}

// The three figures at the top of the page, for the expense categories. Budgetable means budgeted or active: the
// "N of M budgeted" foot counts those.
// coverage is the period's expense coverage read; null when the reporting read is unavailable (no note).
export function budgetSummaryModel(entries: SummaryEntry[], coverage: CoverageStatus | null = null): BudgetSummaryModel {
  const model = budgetSummaryFigures(entries);
  return { ...model, spent: { ...model.spent, note: coverageNote(coverage) } };
}

function budgetSummaryFigures(entries: SummaryEntry[]): BudgetSummaryModel {
  const budgetable = entries.filter((entry) => entry.budgetLimitJpy !== null || !entry.archived).length;
  const budgeted = entries.filter((entry) => entry.budgetLimitJpy !== null);
  const outsideFoot = outsideBudgetsFoot(entries.filter((entry) => entry.budgetLimitJpy === null));
  const outsideFootOptions = { foot: outsideFoot?.text ?? null, footTone: outsideFoot?.tone ?? "default" } as const;
  const health = healthCounts(entries);

  if (budgetable === 0) {
    return {
      budget: card("Monthly budget", "No budget set", { tone: "muted", foot: "Set a budget on an expense category." }),
      spent: card("Total spent", "—", { tone: "muted", foot: "No budgeted categories yet." }),
      remaining: card("Remaining", "—", { tone: "muted", ...outsideFootOptions }),
    };
  }
  // Without a monthly budget (#145) the Monthly budget card is the sum of the category budgets, and its foot says so.
  const budgetCount = `Sum of category budgets · ${budgeted.length} of ${budgetable} budgeted`;

  if (budgeted.length === 0) {
    return {
      budget: card("Monthly budget", yen(ZERO), { tone: "muted", foot: budgetCount }),
      spent: card("Total spent", "—", { tone: "muted", foot: "No budgeted categories yet." }),
      remaining: card("Remaining", "—", { tone: "muted", ...outsideFootOptions }),
    };
  }

  const budgetLimit = sumOf(budgeted.map((entry) => entry.budgetLimitJpy));
  const budgetCard = card("Monthly budget", yen(budgetLimit), { foot: budgetCount });
  const resolvedTotal = sumOf(budgeted.map((entry) => entry.resolvedJpyTotal));
  const left = categoryBudgetsLeft(entries);
  if (left.kind !== "exact") {
    // Some budgeted spend is not converted yet, so no total can be stated and no remaining amount is shown.
    const missing = budgeted.filter((entry) => entry.unresolvedTransactionCount > 0).length;
    const spentValue = resolvedTotal === ZERO ? "Rate missing" : `At least ${yen(resolvedTotal)}`;
    const spentFoot = missing > 0
      ? `${missing} rate${missing === 1 ? "" : "s"} missing · no % shown`
      : "Coverage incomplete · no % shown";
    return {
      budget: budgetCard,
      spent: card("Total spent", spentValue, { foot: spentFoot, footTone: "amber" }),
      remaining: withHealth(card("Remaining", "—", { tone: "muted" }), health, false, outsideFoot),
    };
  }

  if (budgetLimit === ZERO) {
    // Every budget is ¥0: any spending is over by that amount, with a full bar and no percentage.
    const over = left.jpy < ZERO;
    const band = usageBand(resolvedTotal, ZERO);
    const bar = { fillHundredths: usageFillHundredths(resolvedTotal, ZERO), band, valueText: usageValueText(resolvedTotal, ZERO, null) };
    return {
      budget: budgetCard,
      spent: card("Total spent", yen(resolvedTotal), { foot: "— of ¥0 budget", footTone: over ? "red" : "default", bar }),
      remaining: withHealth(over
        ? card("Over budget", yen(-left.jpy), { tone: "red", foot: `Over by ${yen(-left.jpy)} on ¥0 budgets`, footTone: "red" })
        : card("Remaining", yen(ZERO), { foot: "Zero budget" }), health, over, outsideFoot),
    };
  }

  const remaining = left.jpy;
  const band = usageBand(resolvedTotal, budgetLimit);
  const percentLabel = usagePercentLabel(resolvedTotal, budgetLimit);
  const bar = {
    fillHundredths: usageFillHundredths(resolvedTotal, budgetLimit),
    band,
    valueText: usageValueText(resolvedTotal, budgetLimit, percentLabel),
  };
  const footTone: Tone = band === "red" ? "red" : band === "amber" ? "amber" : "default";
  return {
    budget: budgetCard,
    spent: card("Total spent", yen(resolvedTotal), { foot: `${percentLabel ?? "0.00"}% of budget`, footTone, bar }),
    remaining: withHealth(remaining < ZERO
      ? card("Over budget", yen(-remaining), { tone: "red" })
      : card("Remaining", yen(remaining), { tone: "green" }), health, remaining < ZERO, outsideFoot),
  };
}

// The period's spending as the Dashboard's expense total reads it: every expense of the period, with the same
// stored-snapshot and missing-rate fields the monthly reads return. The budget is the caller's, not part of the total.
export type PeriodSpend = Omit<SpendInput, "budgetLimitJpy">;

// The summary when a monthly budget is set for the period (#145). The Monthly budget card is that amount, Total spent
// counts all of the period's expenses (not only budgeted categories), and Remaining is the monthly budget minus all
// spending. The spent card and the drawer read expenseFigures, so they cannot disagree.
export function monthlyBudgetSummaryModel(input: {
  monthlyLimitJpy: string;
  categoryBudgetsJpy: string;
  budgetedCount: number;
  budgetableCount: number;
  expense: PeriodSpend | null;
  coverage: CoverageStatus | null;
  // The category health counts of the budgeted categories (#155), for the Remaining legend.
  health: HealthCounts;
}): BudgetSummaryModel {
  const budget = card("Monthly budget", yen(input.monthlyLimitJpy), {
    foot: `${input.budgetedCount} of ${input.budgetableCount} budgeted`,
  });
  if (input.expense === null) {
    return {
      budget,
      spent: card("Total spent", "Unavailable", { tone: "muted", foot: "Spending could not be loaded." }),
      remaining: card("Remaining", "Unavailable", { tone: "muted" }),
    };
  }
  const figures = expenseFigures({ ...input.expense, budgetLimitJpy: input.monthlyLimitJpy });
  const spentNote = coverageNote(input.coverage);
  const limit = BigInt(input.monthlyLimitJpy);

  const left = budgetLeft(input.monthlyLimitJpy, input.expense);

  if (left.kind !== "exact") {
    const rateMissing = input.expense.unresolvedTransactionCount > 0;
    return {
      budget,
      spent: card("Total spent", figures.spentText, {
        foot: rateMissing ? "Rate missing · no % shown" : "Coverage incomplete · no % shown",
        footTone: "amber",
        note: spentNote,
      }),
      remaining: withHealth(card("Remaining", "—", { tone: "muted" }), input.health, false, null),
    };
  }

  const spent = BigInt(input.expense.resolvedJpyTotal ?? "0");
  if (limit === ZERO) {
    const over = left.jpy < ZERO;
    const bar = figures.usage ? { fillHundredths: figures.usage.fillHundredths, band: figures.usage.band, valueText: figures.usage.valueText } : null;
    return {
      budget,
      spent: card("Total spent", yen(spent), { foot: "— of ¥0 budget", footTone: over ? "red" : "default", bar, note: spentNote }),
      remaining: withHealth(over
        ? card("Over budget", yen(-left.jpy), { tone: "red", foot: `Over by ${yen(-left.jpy)} on ¥0 budget`, footTone: "red" })
        : card("Remaining", yen(ZERO), { foot: "Zero budget" }), input.health, over, null),
    };
  }

  const usage = figures.usage;
  if (usage === null) throw new Error("A non-zero complete monthly budget always has usage.");
  const band = usage.band;
  const footTone: Tone = band === "red" ? "red" : band === "amber" ? "amber" : "default";
  const bar = { fillHundredths: usage.fillHundredths, band, valueText: usage.valueText };
  const over = left.jpy < ZERO;
  return {
    budget,
    spent: card("Total spent", yen(spent), { foot: `${usage.percentLabel ?? "0.00"}% of budget`, footTone, bar, note: spentNote }),
    remaining: withHealth(over
      ? card("Over budget", yen(-left.jpy), { tone: "red" })
      : card("Remaining", yen(left.jpy), { tone: "green" }), input.health, over, null),
  };
}

// The drawer's allocation line (#145): what the category budgets set, and what the monthly budget leaves unallocated.
// Without a monthly budget there is no unallocated amount to show.
export function monthlyAllocationLine(monthlyLimitJpy: string | null, categoryBudgetsJpy: string): string {
  const set = `${yen(categoryBudgetsJpy)} set on categories`;
  if (monthlyLimitJpy === null) return set;
  return `${set} · ${yen(BigInt(monthlyLimitJpy) - BigInt(categoryBudgetsJpy))} not allocated`;
}

// The URL selection of the monthly budget drawer (#145): ?selected=monthly. Category ids are UUIDs, so it cannot clash.
export const MONTHLY_SELECTION = "monthly";

// The budget counts and total the Monthly budget card and drawer read: "N of M budgeted" and the category budgets' sum.
export function budgetTotals(entries: SummaryEntry[]): { budgetedCount: number; budgetableCount: number; sumJpy: string } {
  return {
    budgetedCount: entries.filter((entry) => entry.budgetLimitJpy !== null).length,
    budgetableCount: entries.filter((entry) => entry.budgetLimitJpy !== null || !entry.archived).length,
    sumJpy: sumOf(entries.map((entry) => entry.budgetLimitJpy)).toString(),
  };
}

// Adds spending together, for example the budgeted categories of a period (#145, no monthly budget).
export function sumPeriodSpend(spends: PeriodSpend[]): PeriodSpend {
  const total = (pick: (spend: PeriodSpend) => number) => spends.reduce((sum, spend) => sum + pick(spend), 0);
  return {
    resolvedJpyTotal: sumOf(spends.map((spend) => spend.resolvedJpyTotal)).toString(),
    resolvedTransactionCount: total((spend) => spend.resolvedTransactionCount),
    unresolvedTransactionCount: total((spend) => spend.unresolvedTransactionCount),
    includedTransactionCount: total((spend) => spend.includedTransactionCount),
    natives: sumByCurrency(spends.flatMap((spend) => spend.natives)),
  };
}

// Income (#130): what an income category received in the period, from monthly_category_income. It is the sum of the
// stored conversions only; an unconverted transaction is never counted as zero (the same rule as expenses).
export type IncomeInput = Omit<SpendInput, "budgetLimitJpy">;

export type IncomeFigures = { amountText: string; rateMissing: boolean; nativeNote: string | null };

export function incomeFigures(input: IncomeInput): IncomeFigures {
  const resolved = BigInt(input.resolvedJpyTotal ?? "0");
  const rateMissing = input.unresolvedTransactionCount > 0;
  const amountText = rateMissing ? (resolved === ZERO ? "Rate missing" : `At least ${yen(resolved)}`) : yen(resolved);
  return { amountText, rateMissing, nativeNote: nativeNote(input.natives, input.unresolvedTransactionCount) };
}

export type IncomeSummaryInput = {
  // The period's income total from monthly_dashboard_totals (the first income row carries the kind total).
  resolvedJpyTotal: string | null;
  unresolvedTransactionCount: number;
  activeCategoryCount: number;
  rateMissingCategoryCount: number;
  // Partial coverage and insufficient history are caveats and show their note (the same labels as the expense side);
  // full coverage has none.
  coverage: CoverageStatus | null;
};

// The one card on the Income tab (the mockup's "Received" card). The rate-missing part of the foot is amber, so it is
// returned apart from the rest of the foot.
export type IncomeSummaryCard = {
  label: string;
  value: string;
  foot: string;
  missingFoot: string | null;
  note: string | null;
};

// Null when the period's income totals could not be read.
export function incomeSummaryCard(input: IncomeSummaryInput | null): IncomeSummaryCard {
  if (input === null) return { label: "Received", value: "Unavailable", foot: "Income could not be loaded.", missingFoot: null, note: null };
  const resolved = BigInt(input.resolvedJpyTotal ?? "0");
  const value = input.unresolvedTransactionCount > 0
    ? (resolved === ZERO ? "Rate missing" : `At least ${yen(resolved)}`)
    : yen(resolved);
  const categories = input.activeCategoryCount;
  const missing = input.rateMissingCategoryCount;
  return {
    label: "Received",
    value,
    foot: `${categories} income ${categories === 1 ? "category" : "categories"} · not budgeted`,
    missingFoot: missing === 0 ? null : `${missing} ${missing === 1 ? "rate" : "rates"} missing`,
    note: coverageNote(input.coverage),
  };
}

// A future period (#231): its rates cannot be looked up before the date, so every "missing" in the figures reads "pending".
// Give it figures only, never a category name.
export function withPendingRates<T>(value: T): T {
  if (typeof value === "string") return value.replace(/\b([Rr]ates?) missing\b/g, "$1 pending") as T;
  if (Array.isArray(value)) return value.map((item) => withPendingRates(item)) as T;
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, withPendingRates(item)])) as T;
  }
  return value;
}
