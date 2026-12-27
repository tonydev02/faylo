import "server-only";

import { createSupabaseServerClient } from "@/lib/auth/server";
import { MONTH_START_PATTERN } from "@/lib/validation-patterns";
import { parseBudgetRefusal, type BudgetRefusal } from "./budget-refusal.ts";
import { parseDefaultBudgetRows, type DefaultBudgetSource } from "./default-budgets.ts";

// Issue #193: budgets_in_effect, set_default_budget and adopt_budgets_as_default. The database checks the owner and every rule.

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const WHOLE_YEN_PATTERN = /^(0|[1-9][0-9]*)$/;

// "missing": the category is not an active expense category, or the month has no budgets to copy (P0002).
export type DefaultWriteResult =
  | { ok: true }
  | { ok: false; kind: "unavailable" | "missing" }
  | { ok: false; kind: "refused"; refusal: BudgetRefusal };

function writeResult(error: { code?: string; message?: string; details?: string | null } | null): DefaultWriteResult {
  if (!error) return { ok: true };
  if (error.code === "P0002") return { ok: false, kind: "missing" };
  const refusal = parseBudgetRefusal(error);
  return refusal ? { ok: false, kind: "refused", refusal } : { ok: false, kind: "unavailable" };
}

// Null when the read failed or its answer is not readable.
export async function listDefaultBudgetRows(ownerId: string, periodKey: string): Promise<DefaultBudgetSource[] | null> {
  if (!UUID_PATTERN.test(ownerId) || !MONTH_START_PATTERN.test(periodKey)) return null;
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("budgets_in_effect", { p_period_key: periodKey });
    return error ? null : parseDefaultBudgetRows(data);
  } catch {
    return null;
  }
}

// Sets a default from the current period, or removes it with a null amount. A null categoryId is the overall budget.
export async function saveDefaultBudget(ownerId: string, categoryId: string | null, limitJpy: string | null): Promise<DefaultWriteResult> {
  if (!UUID_PATTERN.test(ownerId) || (categoryId !== null && !UUID_PATTERN.test(categoryId))) return { ok: false, kind: "missing" };
  if (limitJpy !== null && !WHOLE_YEN_PATTERN.test(limitJpy)) return { ok: false, kind: "unavailable" };
  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.rpc("set_default_budget", { p_category_id: categoryId, p_limit_jpy: limitJpy });
    return writeResult(error);
  } catch {
    return { ok: false, kind: "unavailable" };
  }
}

// Makes the defaults equal to one month's budgets in effect. A value the month does not have ends up with no default.
export async function copyMonthToDefaults(ownerId: string, periodKey: string): Promise<DefaultWriteResult> {
  if (!UUID_PATTERN.test(ownerId) || !MONTH_START_PATTERN.test(periodKey)) return { ok: false, kind: "unavailable" };
  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.rpc("adopt_budgets_as_default", { p_period_key: periodKey });
    return writeResult(error);
  } catch {
    return { ok: false, kind: "unavailable" };
  }
}
