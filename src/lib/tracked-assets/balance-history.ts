import "server-only";

import { createSupabaseServerClient } from "@/lib/auth/server";
import { addDays, parseDailyBalanceRows, TRACKED_ASSET_LINE_HISTORY_DAYS, type DailyBalanceRow } from "./balance-line.ts";

// Server wiring for the Tracked Assets line (#70). One owner-scoped RPC call covers the longest window (90 days);
// the 7D and 30D lines are sliced from the same daily totals. Returns null when the history is unavailable.
export async function loadTrackedAssetDailyBalances(today: string): Promise<DailyBalanceRow[] | null> {
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("tracked_asset_daily_balances", {
      p_start_date: addDays(today, -TRACKED_ASSET_LINE_HISTORY_DAYS),
      p_end_date: today,
    });
    if (error) return null;
    return parseDailyBalanceRows(data);
  } catch {
    return null;
  }
}
