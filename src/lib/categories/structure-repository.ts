import "server-only";

import { createSupabaseServerClient } from "@/lib/auth/server";
import { parseMonthlyCategoryRollupRow, type MonthlyCategoryRollupRow } from "./rollup.ts";
import {
  categorySetupPayload,
  parseCategorySetupSummary,
  parseStructureRefusal,
  type CategorySetupEntry,
  type CategorySetupSummary,
  type StructureRefusal,
} from "./structure.ts";

// Issue #198: the repository calls for archive_category, move_subcategory, set_up_categories and monthly_category_rollup.
// Each returns a typed result; a database refusal of the rules comes back as kind "refused" with its StructureRefusal.
// Ownership is checked by the database (private.is_faylo_owner); these functions only reject malformed input before a call.

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MONTH_START_PATTERN = /^\d{4}-\d{2}-01$/;

export type StructureResult<T> =
  | { ok: true; value: T }
  | { ok: false; kind: "unavailable" | "not-found" | "rejected"; refusal?: undefined }
  | { ok: false; kind: "refused"; refusal: StructureRefusal };

type DatabaseError = { code?: unknown; message?: unknown; details?: unknown };

function failure(error: DatabaseError): StructureResult<never> {
  const refusal = parseStructureRefusal(error);
  if (refusal) return { ok: false, kind: "refused", refusal };
  if (error.code === "P0002") return { ok: false, kind: "not-found" };
  if (error.code === "22023") return { ok: false, kind: "rejected" };
  return { ok: false, kind: "unavailable" };
}

// Archives a top-level category and its active subcategories at once. Returns how many subcategories were archived with it.
export async function archiveCategoryWithSubcategories(ownerId: string, categoryId: string): Promise<StructureResult<number>> {
  if (!UUID_PATTERN.test(ownerId) || !UUID_PATTERN.test(categoryId)) return { ok: false, kind: "not-found" };
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("archive_category", { p_category_id: categoryId });
    if (error) return failure(error);
    if (typeof data !== "number" || !Number.isSafeInteger(data) || data < 0) return { ok: false, kind: "unavailable" };
    return { ok: true, value: data };
  } catch {
    return { ok: false, kind: "unavailable" };
  }
}

// Moves an active subcategory under another active top-level category of the same kind. Returns the subcategory's id.
export async function moveSubcategory(ownerId: string, subcategoryId: string, newParentId: string): Promise<StructureResult<string>> {
  if (!UUID_PATTERN.test(ownerId) || !UUID_PATTERN.test(subcategoryId)) return { ok: false, kind: "not-found" };
  if (!UUID_PATTERN.test(newParentId)) return { ok: false, kind: "rejected" };
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("move_subcategory", { p_category_id: subcategoryId, p_new_parent_id: newParentId });
    if (error) return failure(error);
    if (typeof data !== "string" || !UUID_PATTERN.test(data)) return { ok: false, kind: "unavailable" };
    return { ok: true, value: data };
  } catch {
    return { ok: false, kind: "unavailable" };
  }
}

// The one-time setup (#194 decision 20). The mapping must cover every existing category of the owner exactly once.
// A second run is refused with already_set_up.
export async function setUpCategories(ownerId: string, entries: readonly CategorySetupEntry[]): Promise<StructureResult<CategorySetupSummary>> {
  if (!UUID_PATTERN.test(ownerId)) return { ok: false, kind: "not-found" };
  if (entries.some((entry) => !UUID_PATTERN.test(entry.categoryId))) return { ok: false, kind: "rejected" };
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("set_up_categories", { p_mapping: categorySetupPayload(entries) });
    if (error) return failure(error);
    const summary = parseCategorySetupSummary(data);
    if (summary === null) return { ok: false, kind: "unavailable" };
    return { ok: true, value: summary };
  } catch {
    return { ok: false, kind: "unavailable" };
  }
}

// One row per category with spend or a budget in the period, top-level rows rolled up. monthStart is the first day of the month.
export async function listMonthlyCategoryRollup(ownerId: string, monthStart: string): Promise<StructureResult<MonthlyCategoryRollupRow[]>> {
  if (!UUID_PATTERN.test(ownerId) || !MONTH_START_PATTERN.test(monthStart)) return { ok: false, kind: "rejected" };
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("monthly_category_rollup", { p_month_start: monthStart });
    if (error) return failure(error);
    if (!Array.isArray(data)) return { ok: false, kind: "unavailable" };
    const rows = data.map(parseMonthlyCategoryRollupRow);
    if (rows.some((row) => row === null)) return { ok: false, kind: "unavailable" };
    return { ok: true, value: rows as MonthlyCategoryRollupRow[] };
  } catch {
    return { ok: false, kind: "unavailable" };
  }
}
