// In-process memo of live Frankfurter lookups, used only by the read-only suggestion shown when a transaction opens.
// Server memory only: nothing is written to the database. Pure: the clock and the fetcher are injected.
import type { FrankfurterLookup } from "./fx-provider.ts";

export type MemoizedLookup = Extract<FrankfurterLookup, { kind: "found" | "unavailable" }>;

export class LookupMemo {
  private readonly entries = new Map<string, { value: MemoizedLookup; storedAt: number }>();

  private readonly ttlMs: number;
  private readonly maxEntries: number;
  private readonly now: () => number;

  constructor(options: { ttlMs: number; maxEntries: number; now: () => number }) {
    this.ttlMs = options.ttlMs;
    this.maxEntries = options.maxEntries;
    this.now = options.now;
  }

  get size(): number {
    return this.entries.size;
  }

  get(key: string): MemoizedLookup | null {
    const entry = this.entries.get(key);
    if (!entry) return null;
    if (this.now() - entry.storedAt >= this.ttlMs) {
      this.entries.delete(key);
      return null;
    }
    return entry.value;
  }

  set(key: string, value: MemoizedLookup): void {
    this.entries.delete(key);
    this.entries.set(key, { value, storedAt: this.now() });
    // Map keeps insertion order, so the first key is the oldest stored entry.
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }

  delete(key: string): void {
    this.entries.delete(key);
  }
}

// A fresh lookup skips a stored entry (Try again, Try lookup again, the confirm re-check, create and edit).
// Only found and unavailable results are stored; a failed lookup is always asked again.
export async function lookupWithMemo(input: {
  memo: LookupMemo;
  key: string;
  fresh: boolean;
  fetch: () => Promise<FrankfurterLookup>;
}): Promise<FrankfurterLookup> {
  if (!input.fresh) {
    const stored = input.memo.get(input.key);
    if (stored) return stored;
  }
  const result = await input.fetch();
  if (result.kind === "found" || result.kind === "unavailable") input.memo.set(input.key, result);
  return result;
}
