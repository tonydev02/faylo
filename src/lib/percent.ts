// The one percentage rule for every percentage shown on the Dashboard (R1.2, #61; owner decision 2026-12-18):
// two decimals, truncated toward zero. Rounding is never used, so 99.996% shows 99.99%, never 100.00%.
// Returns the number without a % sign, or null when the denominator is zero. Exact integer arithmetic only.
export function percentOf(numerator: bigint, denominator: bigint): string | null {
  if (denominator === BigInt(0)) return null;
  const negative = (numerator < BigInt(0)) !== (denominator < BigInt(0));
  const absoluteNumerator = numerator < BigInt(0) ? -numerator : numerator;
  const absoluteDenominator = denominator < BigInt(0) ? -denominator : denominator;
  const hundredths = absoluteNumerator * BigInt(10_000) / absoluteDenominator;
  const label = `${hundredths / BigInt(100)}.${(hundredths % BigInt(100)).toString().padStart(2, "0")}`;
  return negative && hundredths !== BigInt(0) ? `-${label}` : label;
}
