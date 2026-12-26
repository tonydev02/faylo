import "server-only";

import { createSupabaseServerClient } from "@/lib/auth/server";
import { parseMonthlyCategoryRollupRow, type MonthlyCategoryRollupRow } from "./rollup.ts";
import {
  categorySetupPayload,
  parseCategorySetupSummary,
  structureFailure,
  type CategorySetupEntry,
  type CategorySetupSummary,
  type StructureFailure,
} from "./structure.ts";

// Issue #198: the repository calls for archive_category, move_subcategory, set_up_categories and monthly_category_rollup.
// Each returns a typed result; a database refusal of the rules comes back as kind "refused" with its StructureRefusal.
// Ownership is checked by the database (private.is_faylo_owner); these functions only reject malformed input before a call.

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MONTH_START_PATTERN = /^\d{4}-\d{2}-01$/;

export type StructureResult<T> = { ok: true; value: T } | StructureFailure;

// Archives a top-level category and its active subcategories at once. Returns how many subcategories were archived with it.
export async function archiveCategoryWithSubcategories(ownerId: string, categoryId: string): Promise<StructureResult<number>> {
  if (!UUID_PATTERN.test(ownerId) || !UUID_PATTERN.test(categoryId)) return { ok: false, kind: "not-found" };
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("archive_category", { p_category_id: categoryId });
    if (error) return structureFailure(error);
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
    if (error) return structureFailure(error);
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
    if (error) return structureFailure(error);
    const summary = parseCategorySetupSummary(data);
    if (summary === null) return { ok: false, kind: "unavailable" };
    return { ok: true, value: summary };
  } catch {
    return { ok: false, kind: "unavailable" };
  }
}

// Whether the owner has at least one subcategory, archived or not. Null when the read fails.
export async function hasSubcategories(ownerId: string): Promise<boolean | null> {
  if (!UUID_PATTERN.test(ownerId)) return null;
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.from("categories").select("id").eq("user_id", ownerId).not("parent_id", "is", null).limit(1);
    if (error) return null;
    return (data ?? []).length > 0;
  } catch {
    return null;
  }
}

// Whether the owner has run the one-time setup (#198): a category_setups row exists. Null when the read fails, so the page
// does not claim either state.
export async function isCategorySetUp(ownerId: string): Promise<boolean | null> {
  if (!UUID_PATTERN.test(ownerId)) return null;
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.from("category_setups").select("user_id").eq("user_id", ownerId).maybeSingle();
    if (error) return null;
    return data !== null;
  } catch {
    return null;
  }
}

// The name of a category and its parent, for the texts of a budget refusal (#200). Null when the owner has no such category.
export async function getCategoryWithParent(ownerId: string, categoryId: string): Promise<{ name: string; parentId: string | null; parentName: string | null } | null> {
  if (!UUID_PATTERN.test(ownerId) || !UUID_PATTERN.test(categoryId)) return null;
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.from("categories").select("name,parent_id").eq("user_id", ownerId).eq("id", categoryId).maybeSingle();
    if (error || !data || typeof data.name !== "string") return null;
    if (data.parent_id === null) return { name: data.name, parentId: null, parentName: null };
    if (typeof data.parent_id !== "string" || !UUID_PATTERN.test(data.parent_id)) return null;
    const { data: parent, error: parentError } = await supabase.from("categories").select("name").eq("user_id", ownerId).eq("id", data.parent_id).maybeSingle();
    if (parentError || !parent || typeof parent.name !== "string") return null;
    return { name: data.name, parentId: data.parent_id, parentName: parent.name };
  } catch {
    return null;
  }
}

// One row per category with spend or a budget in the period, top-level rows rolled up. monthStart is the first day of the month.
export async function listMonthlyCategoryRollup(ownerId: string, monthStart: string): Promise<StructureResult<MonthlyCategoryRollupRow[]>> {
  if (!UUID_PATTERN.test(ownerId) || !MONTH_START_PATTERN.test(monthStart)) return { ok: false, kind: "rejected" };
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("monthly_category_rollup", { p_month_start: monthStart });
    if (error) return structureFailure(error);
    if (!Array.isArray(data)) return { ok: false, kind: "unavailable" };
    const rows = data.map(parseMonthlyCategoryRollupRow);
    if (rows.some((row) => row === null)) return { ok: false, kind: "unavailable" };
    return { ok: true, value: rows as MonthlyCategoryRollupRow[] };
  } catch {
    return { ok: false, kind: "unavailable" };
  }
}

// Which of these archived categories have at least one budget row (#202). The setup cannot keep such a category under its own
// name. Null when a read fails. Each category is counted on its own, so no row limit can hide one.
export async function listArchivedWithBudgets(ownerId: string, categoryIds: readonly string[]): Promise<Set<string> | null> {
  if (!UUID_PATTERN.test(ownerId) || categoryIds.some((id) => !UUID_PATTERN.test(id))) return null;
  if (categoryIds.length === 0) return new Set();
  try {
    const supabase = await createSupabaseServerClient();
    const counts = await Promise.all(categoryIds.map((id) => (
      supabase.from("category_budgets").select("id", { count: "exact", head: true }).eq("user_id", ownerId).eq("category_id", id)
    )));
    if (counts.some(({ count, error }) => error !== null || count === null)) return null;
    return new Set(categoryIds.filter((_, index) => (counts[index].count ?? 0) > 0));
  } catch {
    return null;
  }
}
