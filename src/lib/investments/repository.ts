import "server-only";

import { createSupabaseServerClient } from "@/lib/auth/server";
import { investmentValueState, type InvestmentValueState } from "./valuation-state.ts";
import type { InvestmentValueInput } from "./validation.ts";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const AMOUNT_TEXT_PATTERN = /^-?(0|[1-9][0-9]*)(\.[0-9]+)?$/;
const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export type InvestmentAccountState = InvestmentValueState & {
  accountId: string;
  name: string;
  currencyCode: string;
  status: "active" | "archived";
  investedSoFar: string | null;
  investedSoFarOn: string | null;
  valuationId: string | null;
  localToday: string;
};

export type InvestmentValuation = {
  id: string;
  valuedOn: string;
  valueAmount: string;
  updatedAt: string;
};

type ServiceResult<T> = { ok: true; value: T } | { ok: false; kind: "unavailable" | "not-found" };
export type InvestmentMutationResult =
  | { ok: true }
  | { ok: false; kind: "duplicate" | "rejected" | "not-found" | "unavailable"; message?: string };

type RawInvestmentAccount = {
  account_id: string;
  account_name: string;
  currency_code: string;
  account_status: string;
  invested_so_far: string | null;
  invested_so_far_on: string | null;
  valuation_id: string | null;
  valued_on: string | null;
  value_amount: string | null;
  transfers_since: string | null;
  balance: string | null;
  local_today: string;
};

function isNullableAmount(value: unknown): value is string | null {
  return value === null || (typeof value === "string" && AMOUNT_TEXT_PATTERN.test(value));
}

function isNullableDate(value: unknown): value is string | null {
  return value === null || (typeof value === "string" && DATE_ONLY_PATTERN.test(value));
}

function isRawInvestmentAccount(value: unknown): value is RawInvestmentAccount {
  if (typeof value !== "object" || value === null) return false;
  const row = value as Record<string, unknown>;
  return typeof row.account_id === "string" && UUID_PATTERN.test(row.account_id)
    && typeof row.account_name === "string"
    && typeof row.currency_code === "string" && /^[A-Z]{3}$/.test(row.currency_code)
    && (row.account_status === "active" || row.account_status === "archived")
    && isNullableAmount(row.invested_so_far)
    && isNullableDate(row.invested_so_far_on)
    && (row.valuation_id === null || (typeof row.valuation_id === "string" && UUID_PATTERN.test(row.valuation_id)))
    && isNullableDate(row.valued_on)
    && isNullableAmount(row.value_amount)
    && isNullableAmount(row.transfers_since)
    && isNullableAmount(row.balance)
    && typeof row.local_today === "string" && DATE_ONLY_PATTERN.test(row.local_today);
}

function mapInvestmentAccount(row: RawInvestmentAccount): InvestmentAccountState {
  const state = investmentValueState(
    { valuedOn: row.valued_on, balance: row.balance, transfersSince: row.transfers_since },
    row.local_today,
  );
  return {
    ...state,
    accountId: row.account_id,
    name: row.account_name,
    currencyCode: row.currency_code,
    status: row.account_status as "active" | "archived",
    investedSoFar: row.invested_so_far,
    investedSoFarOn: row.invested_so_far_on,
    valuationId: row.valuation_id,
    localToday: row.local_today,
  };
}

// Every investment account the owner has, with its current value (null until the first valuation) and staleness.
export async function listInvestmentAccountStates(ownerId: string): Promise<ServiceResult<InvestmentAccountState[]>> {
  if (!UUID_PATTERN.test(ownerId)) return { ok: false, kind: "unavailable" };
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("investment_account_values");
    if (error || !Array.isArray(data) || !data.every(isRawInvestmentAccount)) return { ok: false, kind: "unavailable" };
    return { ok: true, value: data.map(mapInvestmentAccount) };
  } catch {
    return { ok: false, kind: "unavailable" };
  }
}

// The owner's valuation history for one investment account, newest first. Row-level security limits it to the owner.
export async function listInvestmentValuations(ownerId: string, accountId: string): Promise<ServiceResult<InvestmentValuation[]>> {
  if (!UUID_PATTERN.test(ownerId) || !UUID_PATTERN.test(accountId)) return { ok: false, kind: "not-found" };
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase
      .from("investment_valuations")
      .select("id, valued_on, value_amount::text, updated_at")
      .eq("user_id", ownerId)
      .eq("account_id", accountId)
      .order("valued_on", { ascending: false });
    if (error || !Array.isArray(data)) return { ok: false, kind: "unavailable" };
    const rows = data.map((row) => ({
      id: row.id,
      valued_on: row.valued_on,
      value_amount: row.value_amount,
      updated_at: row.updated_at,
    }));
    if (!rows.every((row) => typeof row.id === "string" && UUID_PATTERN.test(row.id)
      && typeof row.valued_on === "string" && DATE_ONLY_PATTERN.test(row.valued_on)
      && typeof row.value_amount === "string" && AMOUNT_TEXT_PATTERN.test(row.value_amount)
      && typeof row.updated_at === "string" && row.updated_at.length > 0)) {
      return { ok: false, kind: "unavailable" };
    }
    return {
      ok: true,
      value: rows.map((row) => ({
        id: row.id,
        valuedOn: row.valued_on,
        valueAmount: row.value_amount,
        updatedAt: row.updated_at,
      })),
    };
  } catch {
    return { ok: false, kind: "unavailable" };
  }
}

type RpcError = { code?: string; message?: string } | null;

function mutationFailure(error: RpcError): InvestmentMutationResult {
  if (error?.code === "23505") {
    return { ok: false, kind: "duplicate", message: "This account already has a value for that date. Edit that value instead." };
  }
  if (error?.code === "P0002") return { ok: false, kind: "not-found" };
  if (error?.code === "22023" || error?.code === "23514") {
    return { ok: false, kind: "rejected", message: error.code === "23514"
      ? "Use the account's currency precision, for example whole yen for JPY."
      : error.message ?? "This value could not be saved." };
  }
  return { ok: false, kind: "unavailable" };
}

export async function recordInvestmentValuation(
  ownerId: string,
  accountId: string,
  input: InvestmentValueInput,
): Promise<InvestmentMutationResult> {
  if (!UUID_PATTERN.test(ownerId) || !UUID_PATTERN.test(accountId)) return { ok: false, kind: "not-found" };
  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.rpc("record_investment_valuation", {
      p_account_id: accountId,
      p_valued_on: input.valuedOn,
      p_value: input.value,
      p_invested_so_far: input.investedSoFar,
      p_invested_so_far_on: null,
      p_note: null,
    });
    return error ? mutationFailure(error) : { ok: true };
  } catch {
    return { ok: false, kind: "unavailable" };
  }
}

export async function updateInvestmentValuation(
  ownerId: string,
  valuationId: string,
  input: Pick<InvestmentValueInput, "valuedOn" | "value">,
): Promise<InvestmentMutationResult> {
  if (!UUID_PATTERN.test(ownerId) || !UUID_PATTERN.test(valuationId)) return { ok: false, kind: "not-found" };
  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.rpc("update_investment_valuation", {
      p_valuation_id: valuationId,
      p_valued_on: input.valuedOn,
      p_value: input.value,
      p_note: null,
    });
    return error ? mutationFailure(error) : { ok: true };
  } catch {
    return { ok: false, kind: "unavailable" };
  }
}

export async function deleteInvestmentValuation(ownerId: string, valuationId: string): Promise<InvestmentMutationResult> {
  if (!UUID_PATTERN.test(ownerId) || !UUID_PATTERN.test(valuationId)) return { ok: false, kind: "not-found" };
  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.rpc("delete_investment_valuation", { p_valuation_id: valuationId });
    return error ? mutationFailure(error) : { ok: true };
  } catch {
    return { ok: false, kind: "unavailable" };
  }
}

// Posted transfer entries on the given investment accounts: the inputs of the cost rule (#109). Row-level security limits
// them to the owner. The status and kind filters are applied here and repeated in the pure cost rule.
export type InvestmentCostEntry = {
  accountId: string;
  amount: string;
  transactionKind: string;
  status: string;
  occurredOn: string;
  occurredAt: string;
};

type RawCostEntry = {
  account_id: string;
  amount: string;
  transactions: { transaction_kind: string; status: string; occurred_on: string; occurred_at: string };
};

function isRawCostEntry(value: unknown): value is RawCostEntry {
  if (typeof value !== "object" || value === null) return false;
  const row = value as Record<string, unknown>;
  const transaction = row.transactions as Record<string, unknown> | null | undefined;
  return typeof row.account_id === "string" && UUID_PATTERN.test(row.account_id)
    && typeof row.amount === "string" && AMOUNT_TEXT_PATTERN.test(row.amount)
    && typeof transaction === "object" && transaction !== null
    && typeof transaction.transaction_kind === "string"
    && typeof transaction.status === "string"
    && typeof transaction.occurred_on === "string" && DATE_ONLY_PATTERN.test(transaction.occurred_on)
    && typeof transaction.occurred_at === "string" && !Number.isNaN(Date.parse(transaction.occurred_at));
}

export async function listInvestmentCostEntries(
  ownerId: string,
  accountIds: readonly string[],
): Promise<ServiceResult<InvestmentCostEntry[]>> {
  if (!UUID_PATTERN.test(ownerId) || !accountIds.every((id) => UUID_PATTERN.test(id))) return { ok: false, kind: "unavailable" };
  if (accountIds.length === 0) return { ok: true, value: [] };
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase
      .from("account_entries")
      .select("account_id, amount::text, transactions!inner(transaction_kind, status, occurred_on, occurred_at)")
      .eq("user_id", ownerId)
      .in("account_id", [...accountIds])
      .eq("transactions.status", "posted")
      .eq("transactions.transaction_kind", "transfer");
    // The client infers the embedded transaction as a list; PostgREST returns one row for this many-to-one join, so the
    // result is narrowed from unknown by the guard instead.
    const rows: unknown = data;
    if (error || !Array.isArray(rows) || !rows.every(isRawCostEntry)) return { ok: false, kind: "unavailable" };
    return {
      ok: true,
      value: rows.map((row) => ({
        accountId: row.account_id,
        amount: row.amount,
        transactionKind: row.transactions.transaction_kind,
        status: row.transactions.status,
        occurredOn: row.transactions.occurred_on,
        occurredAt: row.transactions.occurred_at,
      })),
    };
  } catch {
    return { ok: false, kind: "unavailable" };
  }
}

// Sets or corrects an investment account's invested so far and its date (#109). The database repeats every rule.
export async function setInvestedSoFar(
  ownerId: string,
  accountId: string,
  input: { investedSoFar: string; investedSoFarOn: string },
): Promise<InvestmentMutationResult> {
  if (!UUID_PATTERN.test(ownerId) || !UUID_PATTERN.test(accountId)) return { ok: false, kind: "not-found" };
  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.rpc("set_investment_invested_so_far", {
      p_account_id: accountId,
      p_invested_so_far: input.investedSoFar,
      p_invested_so_far_on: input.investedSoFarOn,
    });
    return error ? mutationFailure(error) : { ok: true };
  } catch {
    return { ok: false, kind: "unavailable" };
  }
}
