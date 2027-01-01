import { formatMoney, orderCurrencyCodes } from "../accounts/money.ts";
import { sumByCurrency } from "../money.ts";

// The expenses dated later in the current period (#282), for the line of the Daily allowance card. They are not in its figure
// until their date. Amounts stay in their own currency: a date in the future has no exchange rate yet.

// The most rows one answer of the database API holds.
export const LATER_EXPENSES_PAGE_SIZE = 1000;

export type LaterExpensesRange = { after: string; through: string; from: number; to: number };
export type LaterExpensesPage = { rows: readonly unknown[]; total: number };

// One formatted sum per currency: yen, dong and dollars first. Throws on a row that is not an amount.
export function laterExpenseAmounts(rows: readonly unknown[]): string[] {
  const sums = sumByCurrency(rows.map((value) => {
    const row = value as { amount?: unknown; currency_code?: unknown } | null;
    if (typeof row?.amount !== "string" || typeof row.currency_code !== "string") throw new Error("Cannot read a later expense.");
    return { amount: row.amount, currencyCode: row.currency_code };
  }));
  const byCode = new Map(sums.map((sum) => [sum.currencyCode, sum.amount]));
  return orderCurrencyCodes([...byCode.keys()]).map((code) => formatMoney(byCode.get(code) ?? "0", code));
}

// Null when a page failed or rows are missing: an incomplete sum is never shown. One read, unless there are more rows than
// one answer holds; the other pages are then read together.
export async function readLaterExpenses({ today, endOn, readPage }: {
  today: string;
  endOn: string;
  readPage: (range: LaterExpensesRange) => Promise<LaterExpensesPage | null>;
}): Promise<string[] | null> {
  if (endOn <= today) return [];
  const range = { after: today, through: endOn };
  try {
    const first = await readPage({ ...range, from: 0, to: LATER_EXPENSES_PAGE_SIZE - 1 });
    if (first === null) return null;
    const size = first.rows.length;
    if (size === 0) return first.total === 0 ? [] : null;
    const others = await Promise.all(Array.from({ length: Math.ceil(first.total / size) - 1 }, (_, index) => {
      const from = size * (index + 1);
      return readPage({ ...range, from, to: from + size - 1 });
    }));
    const rows = [first, ...others].flatMap((page) => page?.rows ?? []);
    return rows.length === first.total ? laterExpenseAmounts(rows) : null;
  } catch {
    return null;
  }
}
