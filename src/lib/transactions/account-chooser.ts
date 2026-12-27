import type { AccountKind } from "../accounts/account-kinds.ts";
import type { AccountDisplays } from "../accounts/chooser-displays.ts";
import type { AccountTileSource } from "../accounts/tile.ts";
import type { PaymentMethodKind } from "./validation.ts";

// The rows of the account chooser (#234): what each form offers, how the rows are grouped, and how keys move through them.
// Pure, so it is unit tested. The forms decide which accounts and methods are offered; nothing is filtered here.
export type ChooserGroupKey = AccountKind | "card" | null;

export type ChooserOption = {
  // The submitted value. "" is Unassigned.
  id: string;
  name: string;
  // The line under the name: the payment method. Null for an account.
  detail: string | null;
  // Null has no heading.
  group: ChooserGroupKey;
  tile: { type: "account"; account: AccountTileSource } | { type: "icon"; icon: "tag" | "card" };
  // The right side: the balance, or the currency code while amounts are hidden. Null currency: nothing.
  currencyCode: string | null;
  balance: string | null;
  // Set: the row is greyed, cannot be chosen, and shows this in place of the balance.
  disabledReason: string | null;
};

export type ChooserGroup = { key: ChooserGroupKey; heading: string | null; options: ChooserOption[] };

type ChooserAccount = { id: string; name: string; accountKind: AccountKind; currencyCode: string };

type ChooserMethod = {
  id: string;
  name: string;
  methodKind: PaymentMethodKind;
  linkedAccountId: string | null;
  accountName: string | null;
  accountCurrency: string | null;
  accountKind: AccountKind | null;
};

const GROUP_ORDER: readonly ChooserGroupKey[] = [null, "bank", "cash", "investment", "gold", "card"];
const HEADINGS: Record<AccountKind | "card", string> = { bank: "Bank", cash: "Cash", investment: "Investment", gold: "Gold", card: "Credit cards" };
const METHOD_KINDS: Record<PaymentMethodKind, string> = {
  cash: "Cash",
  debit_card: "Debit card",
  credit_card: "Credit card",
  bank_transfer: "Bank transfer",
  other: "Other",
};

export const UNASSIGNED_OPTION: ChooserOption = {
  id: "",
  name: "Unassigned",
  detail: "Needs reconciliation",
  group: null,
  tile: { type: "icon", icon: "tag" },
  currencyCode: null,
  balance: null,
  disabledReason: null,
};

export function accountOptions(accounts: readonly ChooserAccount[], displays: AccountDisplays): ChooserOption[] {
  return accounts.map((account) => ({
    id: account.id,
    name: account.name,
    detail: null,
    group: account.accountKind,
    tile: {
      type: "account",
      account: {
        kind: account.accountKind,
        currencyCode: account.currencyCode,
        archived: false,
        icon: displays[account.id]?.icon ?? null,
        tint: displays[account.id]?.tint ?? null,
      },
    },
    currencyCode: account.currencyCode,
    balance: displays[account.id]?.balance ?? null,
    disabledReason: null,
  }));
}

// "Everyday debit · Debit card". A method named like its type is written once.
function methodLine(method: ChooserMethod): string {
  const kind = METHOD_KINDS[method.methodKind];
  return method.name.trim().toLowerCase() === kind.toLowerCase() ? kind : `${method.name} · ${kind}`;
}

function methodOption(method: ChooserMethod, displays: AccountDisplays): ChooserOption {
  if (method.linkedAccountId === null || method.accountName === null || method.accountKind === null || method.accountCurrency === null) {
    const isCard = method.methodKind === "credit_card";
    return {
      id: method.id,
      name: method.name,
      detail: METHOD_KINDS[method.methodKind],
      group: isCard ? "card" : null,
      tile: { type: "icon", icon: isCard ? "card" : "tag" },
      currencyCode: null,
      balance: null,
      disabledReason: null,
    };
  }
  const [account] = accountOptions([{ id: method.linkedAccountId, name: method.accountName, accountKind: method.accountKind, currencyCode: method.accountCurrency }], displays);
  return { ...account!, id: method.id, detail: methodLine(method) };
}

// Unassigned, then every offered method. The methods of one account stand together, in the order the account first appears.
export function methodOptions(methods: readonly ChooserMethod[], displays: AccountDisplays): ChooserOption[] {
  const rank = new Map<string | null, number>();
  for (const method of methods) if (!rank.has(method.linkedAccountId)) rank.set(method.linkedAccountId, rank.size);
  const sorted = [...methods].sort((left, right) => rank.get(left.linkedAccountId)! - rank.get(right.linkedAccountId)!);
  return [UNASSIGNED_OPTION, ...sorted.map((method) => methodOption(method, displays))];
}

export function chooserGroups(options: readonly ChooserOption[]): ChooserGroup[] {
  return GROUP_ORDER.flatMap((key) => {
    const members = options.filter((option) => option.group === key);
    return members.length === 0 ? [] : [{ key, heading: key === null ? null : HEADINGS[key], options: members }];
  });
}

// The option whose id is submitted. A value that is not offered counts as "", as in a native select whose first option is empty.
export function chosenOption(options: readonly ChooserOption[], value: string): ChooserOption | null {
  return options.find((option) => option.id === value) ?? options.find((option) => option.id === "") ?? null;
}

const PAGE_ROWS = 10;

// The row a key marks. Greyed rows are skipped and the ends stop. Undefined: not a movement key.
export function movedRow(rows: readonly ChooserOption[], activeId: string | null, key: string): string | null | undefined {
  if (!["ArrowDown", "ArrowUp", "PageDown", "PageUp", "Home", "End"].includes(key)) return undefined;
  const usable = rows.filter((row) => row.disabledReason === null);
  if (usable.length === 0) return null;
  const index = usable.findIndex((row) => row.id === activeId);
  let target = usable.length - 1;
  if (key === "Home") target = 0;
  else if (key === "ArrowDown") target = index + 1;
  else if (key === "ArrowUp") target = index - 1;
  else if (key === "PageDown") target = index + PAGE_ROWS;
  else if (key === "PageUp") target = index - PAGE_ROWS;
  return usable[Math.min(Math.max(target, 0), usable.length - 1)]!.id;
}

// The row the typed letters jump to: by the start of the name, else of the line under it. One letter goes to the
// next match after the marked row, as in a native select. Null: no match, so the mark stays.
export function typedRow(rows: readonly ChooserOption[], activeId: string | null, typed: string): string | null {
  const letters = [...typed.toLowerCase()];
  const text = letters.join("");
  const usable = rows.filter((row) => row.disabledReason === null);
  const matching = (needle: string) => {
    const byName = usable.filter((row) => row.name.toLowerCase().startsWith(needle));
    return byName.length > 0 ? byName : usable.filter((row) => row.detail?.toLowerCase().startsWith(needle));
  };
  if (letters.length > 1) {
    const exact = matching(text);
    // A marked row that still matches the longer text stays marked.
    if (exact.length > 0) return exact.some((row) => row.id === activeId) ? activeId : exact[0]!.id;
    if (letters.some((letter) => letter !== letters[0])) return null;
  }
  const cycle = matching(letters[0]!);
  if (cycle.length === 0) return null;
  return cycle[(cycle.findIndex((row) => row.id === activeId) + 1) % cycle.length]!.id;
}
