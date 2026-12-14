import "server-only";

import { createSupabaseServerClient } from "@/lib/auth/server";
import type { TransactionEventKind, TransactionStatus } from "@/lib/transactions/validation";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MOVEMENT_KINDS: Record<TransactionEventKind, true> = {
  income: true,
  expense: true,
  transfer: true,
  card_settlement: true,
  balance_adjustment: true,
};

type RawMovement = {
  transaction_id: string;
  transaction_kind: TransactionEventKind;
  occurred_at: string;
  occurred_on: string;
  transaction_status: TransactionStatus;
  description: string;
  amount: string;
  currency_code: string;
  recorded_at: string;
  counterpart_account_id: string | null;
  counterpart_amount: string | null;
  counterpart_currency_code: string | null;
};

export type AccountMovement = {
  transactionId: string;
  kind: TransactionEventKind;
  occurredAt: string;
  occurredOn: string;
  amount: string;
  currencyCode: string;
  recordedAt: string;
  description: string;
  status: TransactionStatus;
  counterpart: { accountId: string; amount: string; currencyCode: string } | null;
};

export type AccountMovementResult = { ok: true; value: AccountMovement[] } | { ok: false };

function isDecimalAmount(value: unknown): value is string {
  return typeof value === "string" && /^-?(0|[1-9][0-9]*)(?:\\.[0-9]+)?$/.test(value);
}

function isRawMovement(value: unknown): value is RawMovement {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const row = value as Record<string, unknown>;
  const hasCounterpart = row.counterpart_account_id !== null || row.counterpart_amount !== null || row.counterpart_currency_code !== null;
  return typeof row.transaction_id === "string" && UUID_PATTERN.test(row.transaction_id)
    && typeof row.transaction_kind === "string" && Object.hasOwn(MOVEMENT_KINDS, row.transaction_kind)
    && typeof row.occurred_at === "string" && !Number.isNaN(Date.parse(row.occurred_at))
    && typeof row.occurred_on === "string"
    && (row.transaction_status === "posted" || row.transaction_status === "voided")
    && typeof row.description === "string"
    && isDecimalAmount(row.amount)
    && typeof row.currency_code === "string" && /^[A-Z]{3}$/.test(row.currency_code)
    && typeof row.recorded_at === "string" && !Number.isNaN(Date.parse(row.recorded_at))
    && (hasCounterpart
      ? typeof row.counterpart_account_id === "string" && UUID_PATTERN.test(row.counterpart_account_id)
        && isDecimalAmount(row.counterpart_amount)
        && typeof row.counterpart_currency_code === "string" && /^[A-Z]{3}$/.test(row.counterpart_currency_code)
      : true);
}

export async function listAccountMovements(ownerId: string, accountId: string): Promise<AccountMovementResult> {
  if (!UUID_PATTERN.test(ownerId) || !UUID_PATTERN.test(accountId)) return { ok: false };
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase.rpc("account_movement_history", { p_account_id: accountId, p_limit: 50 });
    if (error || !Array.isArray(data) || !data.every(isRawMovement)) return { ok: false };
    return {
      ok: true,
      value: data.map((row) => ({
        transactionId: row.transaction_id,
        kind: row.transaction_kind,
        occurredAt: row.occurred_at,
        occurredOn: row.occurred_on,
        amount: row.amount,
        currencyCode: row.currency_code,
        recordedAt: row.recorded_at,
        description: row.description,
        status: row.transaction_status,
        counterpart: row.counterpart_account_id === null ? null : {
          accountId: row.counterpart_account_id,
          amount: row.counterpart_amount!,
          currencyCode: row.counterpart_currency_code!,
        },
      })),
    };
  } catch {
    return { ok: false };
  }
}
