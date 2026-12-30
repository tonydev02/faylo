// The four sources of the market strip (#272). A credit line a source asks for is added here and nowhere else:
// set `credit` and the strip shows it under the prices.
export const MARKET_SOURCES: Record<"frankfurter" | "bitbank" | "coinbase" | "mufg", { name: string; credit: string | null }> = {
  frankfurter: { name: "Frankfurter", credit: null },
  bitbank: { name: "bitbank", credit: null },
  coinbase: { name: "Coinbase", credit: null },
  mufg: { name: "MUFG AM", credit: null },
};

export type MarketSource = keyof typeof MARKET_SOURCES;

export function marketCredits(): string[] {
  return Object.values(MARKET_SOURCES).flatMap((source) => source.credit === null ? [] : [source.credit]);
}
