import "server-only";

import { createSupabaseServerClient } from "@/lib/auth/server";
import { CORRECTION_NOT_SAVED, openingCorrectionRefusal, type OpeningCorrection, type OpeningCorrectionFormState, type OpeningCorrectionInput } from "./opening-correction.ts";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const AMOUNT_TEXT_PATTERN = /^-?(0|[1-9][0-9]*)(\.[0-9]+)?$/;
const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const isAmount = (value: unknown): value is string => typeof value === "string" && AMOUNT_TEXT_PATTERN.test(value);
const isDate = (value: unknown): value is string => typeof value === "string" && DATE_ONLY_PATTERN.test(value);

// The corrections of one account, newest first (#285). Null when they could not be read. Row-level security limits them to
// the owner; amounts are read as text, so no digit is lost.
export async function listOpeningCorrections(ownerId: string, accountId: string): Promise<OpeningCorrection[] | null> {
  if (!UUID_PATTERN.test(ownerId) || !UUID_PATTERN.test(accountId)) return null;
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase
      .from("account_opening_corrections")
      .select("id, old_opening_balance::text, new_opening_balance::text, old_opening_as_of, new_opening_as_of, reason, corrected_at")
      .eq("user_id", ownerId)
      .eq("account_id", accountId)
      .order("corrected_at", { ascending: false });
    if (error || !Array.isArray(data)) return null;
    const rows: OpeningCorrection[] = [];
    for (const row of data as Record<string, unknown>[]) {
      if (typeof row.id !== "string" || !isAmount(row.old_opening_balance) || !isAmount(row.new_opening_balance)
        || !isDate(row.old_opening_as_of) || !isDate(row.new_opening_as_of)
        || (row.reason !== null && typeof row.reason !== "string")
        || typeof row.corrected_at !== "string" || Number.isNaN(Date.parse(row.corrected_at))) return null;
      rows.push({
        id: row.id,
        oldBalance: row.old_opening_balance,
        newBalance: row.new_opening_balance,
        oldDate: row.old_opening_as_of,
        newDate: row.new_opening_as_of,
        reason: row.reason,
        correctedAt: row.corrected_at,
      });
    }
    return rows;
  } catch {
    return null;
  }
}

// One call: the history row and the account change are saved together or not at all.
export async function correctAccountOpening(
  accountId: string,
  input: OpeningCorrectionInput,
): Promise<{ ok: true } | ({ ok: false } & Pick<OpeningCorrectionFormState, "message" | "errors">)> {
  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.rpc("correct_account_opening", {
      p_account_id: accountId,
      p_opening_balance: input.openingBalance,
      p_opening_as_of: input.openingAsOf,
      p_reason: input.reason,
    });
    return error ? { ok: false, ...openingCorrectionRefusal(error) } : { ok: true };
  } catch {
    return { ok: false, message: CORRECTION_NOT_SAVED };
  }
}
