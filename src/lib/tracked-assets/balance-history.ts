import "server-only";

import { createSupabaseServerClient } from "@/lib/auth/server";
import {
  addDays,
  parseDailyBalanceRows,
  parseInvestmentDailyBalanceRows,
  TRACKED_ASSET_LINE_HISTORY_DAYS,
  type DailyBalanceRow,
} from "./balance-line.ts";

// Server wiring for the Estimated net worth line (#70; investments #108). Two owner-scoped RPC calls cover the longest
// window (90 days): bank and cash, and valued investment accounts. The 7D and 30D lines are sliced from the same daily
// totals. Each returns null when unavailable, and the line is then not shown, so it never silently leaves a kind out.

function windowParams(today: string) {
  return {
    p_start_date: addDays(today, -TRACKED_ASSET_LINE_HISTORY_DAYS),
    p_end_date: today,
  };
}

export async function loadTrackedAssetDailyBalances(today: string): Promise<DailyBalanceRow[] | null> {
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("tracked_asset_daily_balances", windowParams(today));
    if (error) return null;
    return parseDailyBalanceRows(data);
  } catch {
    return null;
  }
}

export async function loadInvestmentDailyBalances(today: string): Promise<DailyBalanceRow[] | null> {
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("investment_account_daily_balances", windowParams(today));
    if (error) return null;
    return parseInvestmentDailyBalanceRows(data);
  } catch {
    return null;
  }
}

// Bank, cash and investment rows together, or null when either read failed.
export async function loadNetWorthDailyBalances(today: string): Promise<DailyBalanceRow[] | null> {
  const [bank, investments] = await Promise.all([loadTrackedAssetDailyBalances(today), loadInvestmentDailyBalances(today)]);
  if (bank === null || investments === null) return null;
  return [...bank, ...investments];
}
