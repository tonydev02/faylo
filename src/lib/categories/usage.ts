import { percentOf } from "../percent.ts";

// The Categories usage bar (#128). Exact integer arithmetic on whole yen, never a floating percentage:
// under 80% is green, 80% up to and including 100% is amber, over 100% is red. A zero budget has no
// percentage: it is red once anything is spent and neutral ("zero") otherwise. No budget has no band.
export type UsageBand = "none" | "zero" | "green" | "amber" | "red";

export function usageBand(spent: bigint, limit: bigint | null): UsageBand {
  if (limit === null) return "none";
  if (limit === BigInt(0)) return spent > BigInt(0) ? "red" : "zero";
  if (spent > limit) return "red";
  // spent >= 80% of limit, written without division so no rounding can move the boundary.
  return spent * BigInt(5) >= limit * BigInt(4) ? "amber" : "green";
}

// Bar width in hundredths of a percent (0 to 10000), so 79.99% is 7999. Over budget fills the bar and no further.
export function usageFillHundredths(spent: bigint, limit: bigint | null): number {
  if (limit === null) return 0;
  if (limit === BigInt(0)) return spent > BigInt(0) ? 10_000 : 0;
  const hundredths = spent * BigInt(10_000) / limit;
  return Number(hundredths > BigInt(10_000) ? BigInt(10_000) : hundredths);
}

// The percentage shown next to the bar: two decimals, truncated (see percentOf). Null when there is no percentage.
export function usagePercentLabel(spent: bigint, limit: bigint | null): string | null {
  if (limit === null) return null;
  return percentOf(spent, limit);
}
