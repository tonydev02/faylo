import { formatMoney, isDecimalAmount, orderCurrencyCodes } from "../accounts/money.ts";
import { sumByCurrency } from "../money.ts";

// The expenses dated later in the current period (#282, #296), for the Daily allowance card. Their amounts are set aside from
// the card at once, not on their date. Amounts stay in their own currency: a date in the future has no exchange rate yet.

// The most rows one answer of the database API holds.
export const LATER_EXPENSES_PAGE_SIZE = 1000;

// categoryId null: no category. accountId null: no account pays, as for a credit card purchase.
export type LaterExpense = { amount: string; currencyCode: string; categoryId: string | null; accountId: string | null };
// estimated: a foreign amount, counted at today's rate until its date.
export type LaterAmount = { amount: string; estimated: boolean };

export type LaterExpensesRange = { after: string; through: string; from: number; to: number };
export type LaterExpensesPage = { rows: readonly unknown[]; total: number };

// One expense from a database row: its amount, currency, category, and the account that pays (0 or 1 entries). Throws on
// anything malformed, so a bad row can never be summed.
export function parseLaterExpense(value: unknown): LaterExpense {
  const row = value as { amount?: unknown; currency_code?: unknown; category_id?: unknown; account_entries?: unknown } | null;
  if (typeof row !== "object" || row === null) throw new Error("Cannot read a later expense.");
  const { amount, currency_code: currencyCode, category_id: categoryId, account_entries: entries } = row;
  if (!isDecimalAmount(amount) || typeof currencyCode !== "string" || !/^[A-Z]{3}$/.test(currencyCode)) throw new Error("Cannot read a later expense.");
  if (categoryId !== null && typeof categoryId !== "string") throw new Error("Cannot read a later expense.");
  if (!Array.isArray(entries) || entries.length > 1) throw new Error("Cannot read a later expense.");
  const [entry] = entries as { account_id?: unknown }[];
  let accountId: string | null = null;
  if (entry !== undefined) {
    if (typeof entry !== "object" || entry === null || typeof entry.account_id !== "string") throw new Error("Cannot read a later expense.");
    accountId = entry.account_id;
  }
  return { amount, currencyCode, categoryId, accountId };
}

// One formatted sum per currency: yen, dong and dollars first. Dong and dollars are estimates, as they are counted at today's rate.
export function laterExpenseAmounts(expenses: readonly LaterExpense[]): LaterAmount[] {
  const sums = sumByCurrency(expenses.map((expense) => ({ amount: expense.amount, currencyCode: expense.currencyCode })));
  const byCode = new Map(sums.map((sum) => [sum.currencyCode, sum.amount]));
  return orderCurrencyCodes([...byCode.keys()]).map((code) => ({
    amount: formatMoney(byCode.get(code) ?? "0", code),
    estimated: code !== "JPY",
  }));
}

// Null when a page failed or rows are missing, or a row is malformed: an incomplete list is never used. One read, unless there
// are more rows than one answer holds; the other pages are then read together.
export async function readLaterExpenses({ today, endOn, readPage }: {
  today: string;
  endOn: string;
  readPage: (range: LaterExpensesRange) => Promise<LaterExpensesPage | null>;
}): Promise<LaterExpense[] | null> {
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
    return rows.length === first.total ? rows.map(parseLaterExpense) : null;
  } catch {
    return null;
  }
}
