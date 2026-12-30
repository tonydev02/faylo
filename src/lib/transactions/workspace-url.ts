import { statusFilterParameter } from "./status-filter.ts";

export type TransactionWorkspaceState = {
  selected?: string;
  create?: string;
  editing?: boolean;
  notice?: string;
  fx?: string;
};

const RETURN_ORIGIN = "https://faylo.invalid";
const RETURN_KEYS = ["q", "kind", "status", "from", "to", "category", "account", "page", "missingJpy"] as const;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// A category or account id in a URL is only checked for shape here; the page checks that the owner has it.
export function isTransactionReferenceId(value: string): boolean {
  return UUID_PATTERN.test(value);
}
const TRANSACTION_KINDS = new Set(["expense", "income", "card_settlement", "transfer", "balance_adjustment"]);
const TRANSACTION_STATUSES = new Set(["posted", "voided", "all"]);
const TRANSACTION_NOTICES = new Set(["created", "settled", "transferred", "adjusted", "corrected", "voided"]);
const FX_NOTICES = new Set(["updated", "retry", "suggested", "changed", "unconfirmed", "already", "not-applicable", "save-failed"]);

export function transactionWorkspaceHref(
  query: Record<string, string | string[] | undefined>,
  state: TransactionWorkspaceState,
): string {
  const params = new URLSearchParams();
  for (const key of RETURN_KEYS) {
    const value = query[key];
    if (typeof value === "string" && value !== "") params.set(key, value);
  }
  if (state.selected) params.set("selected", state.selected);
  if (state.create) params.set("create", state.create);
  if (state.editing) params.set("edit", "1");
  if (state.notice) params.set("notice", state.notice);
  if (state.fx) params.set("fx", state.fx);
  return `/transactions${params.size ? `?${params.toString()}` : ""}`;
}

export type TransactionFilterValues = {
  search: string;
  kind: string;
  status: string;
  occurredFrom: string;
  occurredThrough: string;
  missingJpyConversion: boolean;
  // Empty string when not applied. Ids are lowercase UUIDs.
  categoryId: string;
  accountId: string;
};

// Listing URL for applied filter values only. Omits page, so the result is page one.
export function transactionFilterHref(filters: TransactionFilterValues, state: Pick<TransactionWorkspaceState, "create"> = {}): string {
  return transactionWorkspaceHref({
    q: filters.search,
    kind: filters.kind === "all" ? undefined : filters.kind,
    status: statusFilterParameter(filters.status),
    from: filters.occurredFrom,
    to: filters.occurredThrough,
    missingJpy: filters.missingJpyConversion ? "1" : undefined,
    category: filters.categoryId || undefined,
    account: filters.accountId || undefined,
  }, state);
}

export function safeTransactionReturnTo(value: unknown): string {
  if (typeof value !== "string" || value.length > 2048 || !value.startsWith("/") || value.startsWith("//") || value.includes("\\")) {
    return "/transactions";
  }

  try {
    const url = new URL(value, RETURN_ORIGIN);
    if (url.origin !== RETURN_ORIGIN || url.pathname !== "/transactions" || url.hash) return "/transactions";
    for (const key of url.searchParams.keys()) {
      if (!RETURN_KEYS.includes(key as typeof RETURN_KEYS[number])) return "/transactions";
      if (url.searchParams.getAll(key).length !== 1) return "/transactions";
    }

    const query: Record<string, string> = {};
    const search = url.searchParams.get("q");
    const kind = url.searchParams.get("kind");
    const status = url.searchParams.get("status");
    const from = url.searchParams.get("from");
    const to = url.searchParams.get("to");
    const page = url.searchParams.get("page");
    const missingJpy = url.searchParams.get("missingJpy");
    const category = url.searchParams.get("category");
    const account = url.searchParams.get("account");

    if (search !== null) {
      if (search.length > 120) return "/transactions";
      query.q = search.trim();
    }
    if (kind !== null) {
      if (!TRANSACTION_KINDS.has(kind)) return "/transactions";
      query.kind = kind;
    }
    if (status !== null) {
      if (!TRANSACTION_STATUSES.has(status)) return "/transactions";
      query.status = status;
    }
    for (const [key, date] of [["from", from], ["to", to]] as const) {
      if (date !== null) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return "/transactions";
        query[key] = date;
      }
    }
    if (missingJpy !== null) {
      if (missingJpy !== "1") return "/transactions";
      query.missingJpy = "1";
    }
    for (const [key, reference] of [["category", category], ["account", account]] as const) {
      if (reference !== null) {
        if (!isTransactionReferenceId(reference)) return "/transactions";
        query[key] = reference.toLowerCase();
      }
    }
    if (page !== null) {
      const numericPage = Number(page);
      if (!/^\d{1,5}$/.test(page) || !Number.isSafeInteger(numericPage) || numericPage < 1 || numericPage > 20_000) {
        return "/transactions";
      }
      if (numericPage > 1) query.page = String(numericPage);
    }

    return transactionWorkspaceHref(query, {});
  } catch {
    return "/transactions";
  }
}

export function transactionActionHref(
  returnTo: unknown,
  selected: string,
  state: { notice?: string; fx?: string },
  scrollTop?: unknown,
): string {
  const safeHref = safeTransactionReturnTo(returnTo);
  const params = new URLSearchParams(new URL(safeHref, RETURN_ORIGIN).search);
  if (selected) params.set("selected", selected);
  if (state.notice && TRANSACTION_NOTICES.has(state.notice)) params.set("notice", state.notice);
  if (state.fx && FX_NOTICES.has(state.fx)) params.set("fx", state.fx);

  if (typeof scrollTop === "string" && /^\d{1,7}$/.test(scrollTop)) {
    const value = Number(scrollTop);
    if (Number.isSafeInteger(value) && value > 0 && value <= 1_000_000) params.set("listScroll", String(value));
  }

  return `/transactions${params.size ? `?${params.toString()}` : ""}`;
}
