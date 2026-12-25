// Pure view rules for the account drawer (#136). No DOM or React here.

export const ACCOUNT_KIND_LABELS = { bank: "Bank", cash: "Cash", investment: "Investment ledger", gold: "Gold" } as const;

export type DrawerAccountKind = keyof typeof ACCOUNT_KIND_LABELS;

// The drawer's line under the name: kind, currency and whether the account counts in net worth. An archived account is
// read-only and says so instead.
export function accountDrawerSubtitle(input: {
  kind: DrawerAccountKind;
  currencyCode: string;
  archived: boolean;
  includeInAssets: boolean;
}): string {
  const state = input.archived ? "Archived" : input.includeInAssets ? "Included in net worth" : "Not in net worth";
  return `${ACCOUNT_KIND_LABELS[input.kind]} · ${input.currencyCode} · ${state}`;
}

// The vertical action list (ticket #136): Transfer and Adjust balance. Archived accounts cannot receive activity, so none.
export function accountDrawerActions(input: { archived: boolean }): { key: "transfer" | "adjust"; label: string; href: string }[] {
  if (input.archived) return [];
  return [
    { key: "transfer", label: "Transfer", href: "/transactions?create=transfer" },
    { key: "adjust", label: "Adjust balance", href: "/transactions?create=adjustment" },
  ];
}

// A disclosure shows its latest rows (3) until "See all" is chosen; hiddenCount tells the owner what the rest is.
export function limitedRows<T>(rows: readonly T[], limit: number, showAll: boolean): { shown: T[]; hiddenCount: number } {
  if (showAll || rows.length <= limit) return { shown: [...rows], hiddenCount: 0 };
  return { shown: rows.slice(0, limit), hiddenCount: rows.length - limit };
}

// The balance date in the drawer (#136 mockup: "As of Dec 20, 2026"): the calendar day in Tokyo, with no time or zone.
export function formatDrawerAsOfDate(value: string): string {
  return new Intl.DateTimeFormat("en-US", {
    day: "numeric",
    month: "short",
    timeZone: "Asia/Tokyo",
    year: "numeric",
  }).format(new Date(value));
}

// The line under the opening balance (#137): the balance can be negative, with an example that is true for that type. Gold
// has no opening balance (it starts with its holding), so it has no line.
export const OPENING_BALANCE_NOTES: Record<Exclude<DrawerAccountKind, "gold">, string> = {
  bank: "The balance can be negative, for example an overdraft.",
  cash: "The balance can be negative, for example if more cash has gone out than you hold.",
  investment: "The balance can be negative, for example when withdrawals are larger than the money put in.",
};

export function openingBalanceNote(kind: DrawerAccountKind): string | null {
  return kind === "gold" ? null : OPENING_BALANCE_NOTES[kind];
}
