import "server-only";

import { createSupabaseServerClient } from "@/lib/auth/server";
import type { GoldEntry, GoldEntryKind } from "./ledger.ts";
import type { GoldAccountSummary } from "./summary.ts";
import type { GoldEntryInput } from "./validation.ts";

// Server reads and RPC writes for gold entries (#110). Row-level security limits every read to the owner; the RPCs repeat
// the owner, gold-account, archived, date, shape and oversell rules, so each refusal has a clear message.

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const AMOUNT_TEXT_PATTERN = /^[0-9]+(\.[0-9]+)?$/;
const KINDS: readonly GoldEntryKind[] = ["starting", "buy", "sell", "price"];

export type GoldEntryRecord = GoldEntry & { accountId: string };

export type GoldMutationResult =
  | { ok: true; value?: string }
  | { ok: false; kind: "not-found" | "rejected" | "unavailable"; message?: string };

type ServiceResult<T> = { ok: true; value: T } | { ok: false; kind: "unavailable" };

type RawGoldEntry = {
  id: string;
  account_id: string;
  kind: string;
  occurred_on: string;
  grams: string | null;
  price_per_gram: string | null;
  total_paid: string | null;
  updated_at: string;
};

function isNullableAmount(value: unknown): value is string | null {
  return value === null || (typeof value === "string" && AMOUNT_TEXT_PATTERN.test(value));
}

function isRawGoldEntry(value: unknown): value is RawGoldEntry {
  if (typeof value !== "object" || value === null) return false;
  const row = value as Record<string, unknown>;
  return typeof row.id === "string" && UUID_PATTERN.test(row.id)
    && typeof row.account_id === "string" && UUID_PATTERN.test(row.account_id)
    && typeof row.kind === "string" && KINDS.includes(row.kind as GoldEntryKind)
    && typeof row.occurred_on === "string" && DATE_ONLY_PATTERN.test(row.occurred_on)
    && isNullableAmount(row.grams)
    && isNullableAmount(row.price_per_gram)
    && isNullableAmount(row.total_paid)
    && typeof row.updated_at === "string" && row.updated_at.length > 0;
}

// The owner's gold entries, newest first. Pass an account id to read one account's entries only.
export async function listGoldEntries(ownerId: string, accountId?: string): Promise<ServiceResult<GoldEntryRecord[]>> {
  if (!UUID_PATTERN.test(ownerId) || (accountId !== undefined && !UUID_PATTERN.test(accountId))) {
    return { ok: false, kind: "unavailable" };
  }
  try {
    const supabase = await createSupabaseServerClient();
    let query = supabase
      .from("gold_entries")
      .select("id, account_id, kind, occurred_on, grams::text, price_per_gram::text, total_paid::text, updated_at")
      .eq("user_id", ownerId);
    if (accountId !== undefined) query = query.eq("account_id", accountId);
    const { data, error } = await query
      .order("occurred_on", { ascending: false })
      .order("created_at", { ascending: false });
    if (error || !Array.isArray(data) || !data.every(isRawGoldEntry)) return { ok: false, kind: "unavailable" };
    return {
      ok: true,
      value: data.map((row) => ({
        id: row.id,
        accountId: row.account_id,
        kind: row.kind as GoldEntryKind,
        occurredOn: row.occurred_on,
        grams: row.grams,
        pricePerGram: row.price_per_gram,
        totalPaid: row.total_paid,
        updatedAt: row.updated_at,
      })),
    };
  } catch {
    return { ok: false, kind: "unavailable" };
  }
}

type RawGoldAccountSummary = {
  account_id: string;
  grams_held: string;
  entry_count: number;
};

function isRawGoldAccountSummary(value: unknown): value is RawGoldAccountSummary {
  if (typeof value !== "object" || value === null) return false;
  const row = value as Record<string, unknown>;
  return typeof row.account_id === "string" && UUID_PATTERN.test(row.account_id)
    && typeof row.grams_held === "string" && AMOUNT_TEXT_PATTERN.test(row.grams_held)
    && typeof row.entry_count === "number" && Number.isInteger(row.entry_count) && row.entry_count >= 0;
}

// One summary row per gold account: the grams held on the day and the entry count (#110 review items 4 to 6). The owner
// comes from the session inside the database function, so no page loads every entry just to count them.
export async function listGoldAccountSummaries(ownerId: string, day: string): Promise<ServiceResult<GoldAccountSummary[]>> {
  if (!UUID_PATTERN.test(ownerId) || !DATE_ONLY_PATTERN.test(day)) return { ok: false, kind: "unavailable" };
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("gold_account_summaries", { p_day: day });
    if (error || !Array.isArray(data) || !data.every(isRawGoldAccountSummary)) return { ok: false, kind: "unavailable" };
    return {
      ok: true,
      value: data.map((row) => ({ accountId: row.account_id, gramsHeld: row.grams_held, entryCount: row.entry_count })),
    };
  } catch {
    return { ok: false, kind: "unavailable" };
  }
}

type RpcError = { code?: string; message?: string } | null;

function mutationFailure(error: RpcError): GoldMutationResult {
  if (error?.code === "P0002") return { ok: false, kind: "not-found" };
  if (error?.code === "22023") return { ok: false, kind: "rejected", message: error.message ?? "This entry could not be saved." };
  return { ok: false, kind: "unavailable" };
}

export async function recordGoldEntry(ownerId: string, accountId: string, input: GoldEntryInput): Promise<GoldMutationResult> {
  if (!UUID_PATTERN.test(ownerId) || !UUID_PATTERN.test(accountId)) return { ok: false, kind: "not-found" };
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("record_gold_entry", {
      p_account_id: accountId,
      p_kind: input.kind,
      p_occurred_on: input.occurredOn,
      p_grams: input.grams,
      p_price_per_gram: input.pricePerGram,
      p_total_paid: input.totalPaid,
    });
    if (error) return mutationFailure(error);
    return { ok: true, value: typeof data === "string" ? data : undefined };
  } catch {
    return { ok: false, kind: "unavailable" };
  }
}

// The kind stays as it was. The date, grams, price and total paid are sent as the form has them.
export async function updateGoldEntry(
  ownerId: string,
  entryId: string,
  input: Pick<GoldEntryInput, "occurredOn" | "grams" | "pricePerGram" | "totalPaid">,
): Promise<GoldMutationResult> {
  if (!UUID_PATTERN.test(ownerId) || !UUID_PATTERN.test(entryId)) return { ok: false, kind: "not-found" };
  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.rpc("update_gold_entry", {
      p_entry_id: entryId,
      p_occurred_on: input.occurredOn,
      p_grams: input.grams,
      p_price_per_gram: input.pricePerGram,
      p_total_paid: input.totalPaid,
    });
    return error ? mutationFailure(error) : { ok: true };
  } catch {
    return { ok: false, kind: "unavailable" };
  }
}

export async function deleteGoldEntry(ownerId: string, entryId: string): Promise<GoldMutationResult> {
  if (!UUID_PATTERN.test(ownerId) || !UUID_PATTERN.test(entryId)) return { ok: false, kind: "not-found" };
  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.rpc("delete_gold_entry", { p_entry_id: entryId });
    return error ? mutationFailure(error) : { ok: true };
  } catch {
    return { ok: false, kind: "unavailable" };
  }
}
