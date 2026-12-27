"use server";

// The month grid's availability read (#196): which months of one year hold transactions. The owner is checked by
// requireOwner; the reads run under the owner's row-level security.
import { requireOwner } from "@/lib/auth/server";
import { latestPeriodKey, monthsOfYear, parsePeriodYearInput } from "@/lib/dashboard/period-navigation";
import { listPeriodKeysWithTransactions } from "@/lib/dashboard/repository";

export type PeriodYearResult = { ok: true; withTransactions: string[] } | { ok: false };

export async function loadPeriodYear(input: unknown): Promise<PeriodYearResult> {
  const owner = await requireOwner();
  const parsed = parsePeriodYearInput(input);
  if (!parsed.ok) return { ok: false };
  const { year, earliestKey, currentKey } = parsed.value;
  const keys = monthsOfYear(year).filter((key) => key >= earliestKey && key <= latestPeriodKey(currentKey));
  if (keys.length === 0) return { ok: true, withTransactions: [] };
  const result = await listPeriodKeysWithTransactions(owner.id, keys);
  return result.ok ? { ok: true, withTransactions: result.value } : { ok: false };
}
