import "server-only";

import { NO_PRICES, readMarketPrices, type MarketCache } from "./prices.ts";
import { marketStripView, type MarketStripView } from "./strip-view.ts";

// Kept in the server's memory: public prices only, nothing stored in the database (#272). It hangs on globalThis so a
// development reload keeps it and the browser tests can put their stand-in there (tests/browser/market-feeds.mjs).
const shared = globalThis as typeof globalThis & { __fayloMarketCache?: MarketCache };

// Server wiring of the market strip. It never rejects, so a page can start it early and pass it on.
export async function loadMarketStrip({ today, timezone }: { today: string; timezone: string }): Promise<MarketStripView> {
  try {
    // FAYLO_FX_PROVIDER_REFRESH=disabled (browser runs and review captures) turns every outside price service off.
    const prices = process.env.FAYLO_FX_PROVIDER_REFRESH === "disabled" ? NO_PRICES : await readMarketPrices({
      cache: (shared.__fayloMarketCache ??= new Map()),
      fetcher: (url, init) => fetch(url, init),
      log: (source, reason) => console.warn(`[market] ${source}: ${reason}`),
    });
    return marketStripView(prices, { today, timezone, now: Date.now() });
  } catch {
    return { kind: "unavailable" };
  }
}
