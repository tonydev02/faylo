// Pure page-number model for the Transactions list pager (#161). No I/O: the page, count and items come from the caller.

export const TRANSACTION_LIST_PAGE_SIZE = 10;
// The highest page the history query accepts (repository validation).
export const MAX_TRANSACTION_PAGE = 20_000;
// Up to this many pages every number is shown; above it the list is truncated.
const SHOW_ALL_UP_TO = 7;

export type PageItem = { type: "page"; page: number } | { type: "gap" };

export function pageCount(total: number, pageSize: number): number {
  return Math.max(1, Math.ceil(Math.max(0, total) / pageSize));
}

export function clampPage(requested: number, count: number): number {
  if (!Number.isFinite(requested) || requested < 1) return 1;
  return Math.min(Math.floor(requested), Math.max(1, count));
}

// Anything that is not a positive whole number means the first page. Larger numbers are capped at the query's limit;
// a page past the last one is clamped by the caller once the count is known.
export function parsePageParam(raw: string | undefined): number {
  if (typeof raw !== "string" || !/^[1-9]\d*$/.test(raw)) return 1;
  return Math.min(Number(raw), MAX_TRANSACTION_PAGE);
}

const page = (value: number): PageItem => ({ type: "page", page: value });
const gap: PageItem = { type: "gap" };

// First page, last page, the current page and one neighbour each side. A hidden run of one page is shown as its number;
// a longer hidden run becomes a gap (the ellipsis).
export function pageItems(current: number, count: number): PageItem[] {
  const last = Math.max(1, count);
  if (last <= SHOW_ALL_UP_TO) return Array.from({ length: last }, (_, index) => page(index + 1));
  const now = clampPage(current, last);
  const shown = [...new Set([1, last, now - 1, now, now + 1])]
    .filter((value) => value >= 1 && value <= last)
    .sort((a, b) => a - b);
  const items: PageItem[] = [];
  let previous = 0;
  for (const value of shown) {
    const hidden = value - previous - 1;
    if (hidden === 1) items.push(page(previous + 1));
    else if (hidden > 1) items.push(gap);
    items.push(page(value));
    previous = value;
  }
  return items;
}

// The row numbers a page shows, for "Showing 41–50 of 118 transactions". Null when the page has no rows.
export function pageSpan(pageNumber: number, pageSize: number, shown: number): { first: number; last: number } | null {
  if (shown <= 0) return null;
  const first = (pageNumber - 1) * pageSize + 1;
  return { first, last: first + shown - 1 };
}

// "Showing 41–50 of 117 transactions": the rows the page shows and the server total the pager counts (#161). Kept rows
// are never added to the total, so the range and N agree with the pager.
export function showingLabel(span: { first: number; last: number }, total: number, format: (value: number) => string): string {
  return `Showing ${format(span.first)}–${format(span.last)} of ${format(total)} transactions`;
}

export function pageStatusLabel(current: number, count: number, format: (value: number) => string): string {
  return `Page ${format(current)} of ${format(count)}`;
}
