import {
  bitcoinJpyFeed, bitcoinUsdFeed, exchangeRateFeed, fundPriceFeed, readFeed,
  type BitcoinJpy, type BitcoinUsd, type ExchangeRate, type FeedFailure, type FeedOptions, type FundPrice, type MarketFeed,
} from "./feeds.ts";
import type { MarketSource } from "./sources.ts";

export type MarketPrices = {
  exchangeRate: ExchangeRate | null;
  bitcoinJpy: BitcoinJpy | null;
  bitcoinUsd: BitcoinUsd | null;
  fund: FundPrice | null;
};

export type MarketCache = Map<string, { value: unknown; fetchedAt: number }>;

export const NO_PRICES: MarketPrices = { exchangeRate: null, bitcoinJpy: null, bitcoinUsd: null, fund: null };

// Reads the four feeds side by side; one failing never touches the others. A good answer is reused for its feed's lifetime.
// When a refresh fails, the last good answer is returned with its own date or time, and strip-view.ts decides whether it is
// still fit to show. Next's timed cache is not used: it answers with the old value first, which for one owner who opens the
// Dashboard now and then would be an hours-old Bitcoin price.
export async function readMarketPrices({ cache, log, ...options }: FeedOptions & {
  cache: MarketCache;
  log: (source: MarketSource, reason: FeedFailure) => void;
}): Promise<MarketPrices> {
  const now = options.now ?? Date.now;
  const read = async <Value>(feed: MarketFeed<Value>): Promise<Value | null> => {
    // Each URL has one feed, so the kept value has that feed's type.
    const kept = cache.get(feed.url) as { value: Value; fetchedAt: number } | undefined;
    if (kept && now() - kept.fetchedAt < feed.lifetimeMs) return kept.value;
    const result = await readFeed(feed, options);
    if (result.ok) {
      cache.set(feed.url, { value: result.value, fetchedAt: now() });
      return result.value;
    }
    log(feed.source, result.reason);
    return kept?.value ?? null;
  };
  const [exchangeRate, bitcoinJpy, bitcoinUsd, fund] = await Promise.all([
    read(exchangeRateFeed), read(bitcoinJpyFeed), read(bitcoinUsdFeed), read(fundPriceFeed),
  ]);
  return { exchangeRate, bitcoinJpy, bitcoinUsd, fund };
}
