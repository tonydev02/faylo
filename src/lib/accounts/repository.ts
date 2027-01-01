import "server-only";

import { createSupabaseServerClient } from "@/lib/auth/server";
import { isCategoryIconKey } from "@/lib/categories/icons";
import { isCategoryTint } from "@/lib/categories/tints";
import { deleteUnusedAccountWithClient } from "./delete-unused-account";
import type { AccountAppearance } from "./tile";
import type { AccountKind, NewAccountInput } from "./validation";

export type TrackedAccount = {
  id: string;
  name: string;
  accountKind: AccountKind;
  currencyCode: string;
  openingBalance: string;
  openingAsOf: string;
  includeInAssets: boolean;
  status: "active" | "archived";
  balance: string | null;
  asOf: string;
};

export type AccountWithAppearance = TrackedAccount & AccountAppearance;

type ServiceResult<T> = { ok: true; value: T } | { ok: false; kind: "unavailable" | "not-found" | "blocked" | "confirmation-required" };

type RawAccount = {
  account_id: string;
  name: string;
  account_kind: AccountKind;
  currency_code: string;
  opening_balance: string;
  opening_as_of: string;
  include_in_assets: boolean;
  status: "active" | "archived";
  balance: string | null;
  as_of: string;
};

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ACCOUNT_KINDS: Record<AccountKind, true> = { bank: true, cash: true, investment: true, gold: true };
const ACCOUNT_STATUSES: Record<"active" | "archived", true> = { active: true, archived: true };

function isRawAccount(value: unknown): value is RawAccount {
  if (typeof value !== "object" || value === null) return false;
  const row = value as Record<string, unknown>;
  return typeof row.account_id === "string"
    && UUID_PATTERN.test(row.account_id)
    && typeof row.name === "string"
    && typeof row.account_kind === "string"
    && Object.hasOwn(ACCOUNT_KINDS, row.account_kind)
    && typeof row.currency_code === "string"
    && typeof row.opening_balance === "string"
    && typeof row.opening_as_of === "string"
    && typeof row.include_in_assets === "boolean"
    && typeof row.status === "string"
    && Object.hasOwn(ACCOUNT_STATUSES, row.status)
    && (row.balance === null || typeof row.balance === "string")
    && typeof row.as_of === "string";
}

function mapAccount(row: RawAccount): TrackedAccount {
  return {
    id: row.account_id,
    name: row.name,
    accountKind: row.account_kind,
    currencyCode: row.currency_code,
    openingBalance: row.opening_balance,
    openingAsOf: row.opening_as_of,
    includeInAssets: row.include_in_assets,
    status: row.status,
    balance: row.balance,
    asOf: row.as_of,
  };
}


export async function listAccounts(ownerId: string): Promise<ServiceResult<TrackedAccount[]>> {
  if (!UUID_PATTERN.test(ownerId)) return { ok: false, kind: "unavailable" };

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("account_balances_as_of");
    if (error || !Array.isArray(data) || !data.every(isRawAccount)) return { ok: false, kind: "unavailable" };
    return { ok: true, value: data.map(mapAccount) };
  } catch {
    return { ok: false, kind: "unavailable" };
  }
}

export async function getAccount(ownerId: string, accountId: string): Promise<ServiceResult<TrackedAccount | null>> {
  if (!UUID_PATTERN.test(ownerId) || !UUID_PATTERN.test(accountId)) return { ok: true, value: null };
  const result = await listAccounts(ownerId);
  if (!result.ok) return result;
  return { ok: true, value: result.value.find((account) => account.id === accountId) ?? null };
}

// The icon and colour the owner chose per account (#233). It is a read of its own, so the balance function stays as it is.
// Null when it fails: the tiles are then automatic, and no form writes a choice the owner did not make.
export async function listAccountAppearances(ownerId: string): Promise<ReadonlyMap<string, AccountAppearance> | null> {
  if (!UUID_PATTERN.test(ownerId)) return null;

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.from("accounts").select("id,icon,tint").eq("user_id", ownerId);
    if (error || !Array.isArray(data)) return null;
    return new Map(data.map((row) => [String(row.id), {
      icon: isCategoryIconKey(row.icon) ? row.icon : null,
      tint: isCategoryTint(row.tint) ? row.tint : null,
    }]));
  } catch {
    return null;
  }
}

// The accounts the owner ticked for Available balance (#296), archived ones included, with every account's appearance. A failed
// read or a malformed row is unavailable, so no choice is shown or used as if the owner had made it.
export async function listAllowanceChoices(ownerId: string): Promise<ServiceResult<{ ticked: ReadonlySet<string>; appearances: ReadonlyMap<string, AccountAppearance> }>> {
  if (!UUID_PATTERN.test(ownerId)) return { ok: false, kind: "unavailable" };

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.from("accounts").select("id,icon,tint,counts_in_allowance").eq("user_id", ownerId);
    if (error || !Array.isArray(data) || data.some((row) => typeof row.counts_in_allowance !== "boolean")) return { ok: false, kind: "unavailable" };
    return {
      ok: true,
      value: {
        ticked: new Set(data.filter((row) => row.counts_in_allowance === true).map((row) => String(row.id))),
        appearances: new Map(data.map((row) => [String(row.id), {
          icon: isCategoryIconKey(row.icon) ? row.icon : null,
          tint: isCategoryTint(row.tint) ? row.tint : null,
        }])),
      },
    };
  } catch {
    return { ok: false, kind: "unavailable" };
  }
}

// Saves the owner's whole choice of accounts for Available balance in one database call (#296). Null means every active bank and
// cash account counts. A list must not be empty and must hold account ids; the database refuses ids that are not the owner's
// active bank or cash accounts, and those refusals are "rejected".
export async function setAllowanceAccounts(
  ownerId: string,
  accountIds: readonly string[] | null,
): Promise<{ ok: true } | { ok: false; kind: "rejected" | "unavailable" }> {
  if (!UUID_PATTERN.test(ownerId)) return { ok: false, kind: "rejected" };
  if (accountIds !== null && (accountIds.length === 0 || !accountIds.every((id) => UUID_PATTERN.test(id)))) return { ok: false, kind: "rejected" };

  try {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.rpc("set_allowance_accounts", { p_account_ids: accountIds === null ? null : [...accountIds] });
    if (error) return error.code === "P0002" || error.code === "22023" ? { ok: false, kind: "rejected" } : { ok: false, kind: "unavailable" };
    return { ok: true };
  } catch {
    return { ok: false, kind: "unavailable" };
  }
}

export async function createAccount(
  ownerId: string,
  input: NewAccountInput,
  appearance: Partial<AccountAppearance> = {},
): Promise<ServiceResult<string>> {
  if (!UUID_PATTERN.test(ownerId)) return { ok: false, kind: "unavailable" };

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase
      .from("accounts")
      .insert({
        user_id: ownerId,
        name: input.name,
        account_kind: input.accountKind,
        currency_code: input.currencyCode,
        opening_balance: input.openingBalance,
        opening_as_of: input.openingAsOf,
        include_in_assets: input.includeInAssets,
        ...appearance,
      })
      .select("id")
      .single();

    if (error || typeof data?.id !== "string" || !UUID_PATTERN.test(data.id)) return { ok: false, kind: "unavailable" };
    return { ok: true, value: data.id };
  } catch {
    return { ok: false, kind: "unavailable" };
  }
}

export async function updateActiveAccount(
  ownerId: string,
  accountId: string,
  values: { name: string; includeInAssets: boolean; appearance?: Partial<AccountAppearance> },
): Promise<ServiceResult<string>> {
  if (!UUID_PATTERN.test(ownerId) || !UUID_PATTERN.test(accountId)) return { ok: false, kind: "not-found" };

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase
      .from("accounts")
      .update({ name: values.name, include_in_assets: values.includeInAssets, ...values.appearance })
      .eq("user_id", ownerId)
      .eq("id", accountId)
      .eq("status", "active")
      .select("id")
      .maybeSingle();

    if (error) return { ok: false, kind: "unavailable" };
    if (!data) return { ok: false, kind: "not-found" };
    return { ok: true, value: data.id };
  } catch {
    return { ok: false, kind: "unavailable" };
  }
}

export async function archiveActiveAccount(ownerId: string, accountId: string): Promise<ServiceResult<string>> {
  if (!UUID_PATTERN.test(ownerId) || !UUID_PATTERN.test(accountId)) return { ok: false, kind: "not-found" };

  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase
      .from("accounts")
      .update({ status: "archived" })
      .eq("user_id", ownerId)
      .eq("id", accountId)
      .eq("status", "active")
      .select("id")
      .maybeSingle();

    if (error) return { ok: false, kind: "unavailable" };
    if (!data) return { ok: false, kind: "not-found" };
    return { ok: true, value: data.id };
  } catch {
    return { ok: false, kind: "unavailable" };
  }
}
export async function deleteUnusedAccount(
  ownerId: string,
  accountId: string,
  confirmationName: string,
): Promise<ServiceResult<string>> {
  if (!UUID_PATTERN.test(ownerId) || !UUID_PATTERN.test(accountId)) return { ok: false, kind: "not-found" };

  try {
    const supabase = await createSupabaseServerClient();
    return await deleteUnusedAccountWithClient(supabase, ownerId, accountId, confirmationName);
  } catch {
    return { ok: false, kind: "unavailable" };
  }
}
