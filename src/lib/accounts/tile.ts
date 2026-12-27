import type { AccountKind } from "./account-kinds.ts";
import { isCategoryIconKey, type CategoryIconKey } from "../categories/icons.ts";
import { isCategoryTint, type CategoryTint } from "../categories/tints.ts";

// The tile of an account (#135, #233). Without a choice it is derived from the type, the currency and the archived state.
// The owner can choose an icon, a colour or both; each half falls back on its own. An archived account always shows the
// archive tile, whatever is stored.

// What the owner chose; null means automatic.
export type AccountAppearance = { icon: CategoryIconKey | null; tint: CategoryTint | null };

export type AutomaticTileIcon = "bank" | "cash" | "investment" | "gold" | "globe" | "archive";

export type AccountTileSource = {
  kind: AccountKind;
  currencyCode: string;
  archived: boolean;
  icon?: string | null;
  tint?: string | null;
};

export type AccountTileView = {
  icon: { source: "automatic"; key: AutomaticTileIcon } | { source: "chosen"; key: CategoryIconKey };
  tint: CategoryTint;
};

const AUTOMATIC_TINTS: Record<AutomaticTileIcon, CategoryTint> = {
  bank: "blue",
  cash: "green",
  investment: "teal",
  gold: "neutral",
  globe: "violet",
  archive: "neutral",
};

export function accountTile(account: AccountTileSource): AccountTileView {
  if (account.archived) return { icon: { source: "automatic", key: "archive" }, tint: AUTOMATIC_TINTS.archive };
  const automatic: AutomaticTileIcon = account.currencyCode !== "JPY" ? "globe" : account.kind;
  return {
    icon: isCategoryIconKey(account.icon) ? { source: "chosen", key: account.icon } : { source: "automatic", key: automatic },
    tint: isCategoryTint(account.tint) ? account.tint : AUTOMATIC_TINTS[automatic],
  };
}

// Adds each account's stored choice. A failed read (null) leaves every tile automatic.
export function withAppearance<T extends { id: string }>(
  accounts: readonly T[],
  appearances: ReadonlyMap<string, AccountAppearance> | null,
): (T & AccountAppearance)[] {
  return accounts.map((account) => ({
    ...account,
    icon: appearances?.get(account.id)?.icon ?? null,
    tint: appearances?.get(account.id)?.tint ?? null,
  }));
}

// The two fields of an account form. An absent field was not changed and is not written; an empty one clears the choice.
export function parseAccountAppearance(fields: { icon: unknown; tint: unknown }):
  | { ok: true; value: Partial<AccountAppearance> }
  | { ok: false; message: string } {
  const value: Partial<AccountAppearance> = {};
  if (fields.icon !== undefined) {
    if (fields.icon !== "" && !isCategoryIconKey(fields.icon)) return { ok: false, message: "Choose an icon from the list." };
    value.icon = fields.icon === "" ? null : fields.icon;
  }
  if (fields.tint !== undefined) {
    if (fields.tint !== "" && !isCategoryTint(fields.tint)) return { ok: false, message: "Choose a colour from the list." };
    value.tint = fields.tint === "" ? null : fields.tint;
  }
  return { ok: true, value };
}
