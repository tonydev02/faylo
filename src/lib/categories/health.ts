import { calculateBudgetProgress } from "../dashboard/presentation.ts";
import { usageBand } from "./usage.ts";

// The Remaining card's health legend (#155). The three groups are the usage bands (usage.ts): Healthy under 80%,
// Near limit 80% to 100% inclusive, Over above 100%. No new thresholds. Only budgeted expense categories count.
// A category whose spend is not fully converted is Over when its known spend already is, and otherwise is counted as
// rate missing (it is in no group). Zero budgets follow usage.ts: a zero budget is Over once anything is spent, and
// otherwise Healthy (nothing is over, nothing is near). Whole yen, exact arithmetic; nothing here recalculates money.

export type CategoryHealth = "healthy" | "near" | "over" | "rate_missing";

export type HealthCounts = {
  // Budgeted expense categories in the period: the N of the line.
  budgeted: number;
  healthy: number;
  near: number;
  over: number;
  rateMissing: number;
};

export type HealthInput = {
  budgetLimitJpy: string | null;
  resolvedJpyTotal: string | null;
  resolvedTransactionCount: number;
  unresolvedTransactionCount: number;
  includedTransactionCount: number;
};

// The health of one category, or null when it has no budget in the period.
export function categoryHealth(input: HealthInput): CategoryHealth | null {
  const progress = calculateBudgetProgress({
    limitJpy: input.budgetLimitJpy,
    resolvedJpyTotal: input.resolvedJpyTotal,
    resolvedTransactionCount: input.resolvedTransactionCount,
    unresolvedTransactionCount: input.unresolvedTransactionCount,
    includedTransactionCount: input.includedTransactionCount,
  });
  if (progress.status === "unbudgeted") return null;
  const spent = BigInt(input.resolvedJpyTotal ?? "0");
  const limit = BigInt(input.budgetLimitJpy ?? "0");
  if (progress.status === "complete" || progress.status === "zero_limit") {
    const band = usageBand(spent, limit);
    if (band === "red") return "over";
    if (band === "amber") return "near";
    return "healthy";
  }
  // Not fully converted: the known spend is a floor, so it is Over only when it already exceeds the budget.
  return spent > limit ? "over" : "rate_missing";
}

export function healthCounts(entries: HealthInput[]): HealthCounts {
  const counts: HealthCounts = { budgeted: 0, healthy: 0, near: 0, over: 0, rateMissing: 0 };
  for (const entry of entries) {
    const health = categoryHealth(entry);
    if (health === null) continue;
    counts.budgeted += 1;
    if (health === "healthy") counts.healthy += 1;
    else if (health === "near") counts.near += 1;
    else if (health === "over") counts.over += 1;
    else counts.rateMissing += 1;
  }
  return counts;
}

function categories(count: number): string {
  return count === 1 ? "category" : "categories";
}

// The line under Remaining. remainingOver is whether the total is over budget (the card then reads Over budget), so
// the line names the over categories even when there are none to name, which keeps the card and the line consistent.
// Null when no category has a budget.
export function healthLine(counts: HealthCounts, remainingOver: boolean): string | null {
  const total = counts.budgeted;
  if (total === 0) return null;
  const missing = counts.rateMissing > 0 ? ` · ${counts.rateMissing} rate missing` : "";
  if (counts.over > 0 || remainingOver) {
    return `${counts.over} of ${total} ${categories(total)} over budget${missing}`;
  }
  if (counts.rateMissing > 0) return `No category known over budget${missing}`;
  return `All ${total} ${categories(total)} within budget`;
}
