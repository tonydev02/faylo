import type { SupabaseClient } from "@supabase/supabase-js";

export type PaymentMethodDeleteFailure = "unavailable" | "not-found" | "in-use";

// #289: the payment methods no transaction uses. Every transaction counts, voided ones too: they still name their method.
// One transaction per method is enough to know. A method whose use cannot be read counts as used.
export async function listUnusedPaymentMethodIdsWithClient(
  supabase: SupabaseClient,
  ownerId: string,
): Promise<{ ok: true; value: string[] } | { ok: false; kind: "unavailable" }> {
  const { data, error } = await supabase
    .from("payment_methods")
    .select("id,transactions!transactions_payment_method_fk(id)")
    .eq("user_id", ownerId)
    .limit(1, { referencedTable: "transactions" });
  if (error || !Array.isArray(data)) return { ok: false, kind: "unavailable" };
  return { ok: true, value: data.filter((row) => Array.isArray(row.transactions) && row.transactions.length === 0).map((row) => String(row.id)) };
}

// The database decides whether the method is unused, in the delete itself: its foreign key (ON DELETE RESTRICT) refuses
// a method that any transaction names, also one added a moment ago.
export async function deletePaymentMethodWithClient(
  supabase: SupabaseClient,
  ownerId: string,
  methodId: string,
): Promise<{ ok: true; value: string } | { ok: false; kind: PaymentMethodDeleteFailure }> {
  const { data, error } = await supabase
    .from("payment_methods")
    .delete()
    .eq("user_id", ownerId)
    .eq("id", methodId)
    .select("id")
    .maybeSingle();
  if (error) return { ok: false, kind: error.code === "23503" ? "in-use" : "unavailable" };
  if (!data) return { ok: false, kind: "not-found" };
  return { ok: true, value: String(data.id) };
}
