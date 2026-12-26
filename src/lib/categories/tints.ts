import { categoryIconFor, type CategoryIconKey } from "./icons.ts";

// #144: the tile tint of a category, one fixed tint per icon key. The five tints and their colours are the
// Categories mockup's (its data-tint values); the mapping is the mockup's sample categories. No amber or red.
// #198: a category can store its own tint (categories.tint, ten keys: these five and clay, gold, sky, indigo, pink).
// Icon keys added in #198 have no fixed tint here and read as neutral until the tile work (#199) picks their tint.
export const CATEGORY_TINTS = ["green", "blue", "violet", "teal", "neutral", "clay", "gold", "sky", "indigo", "pink"] as const;

export type CategoryTint = (typeof CATEGORY_TINTS)[number];

const TINT_BY_ICON: Partial<Record<CategoryIconKey, CategoryTint>> = {
  fork: "teal",
  cup: "teal",
  basket: "green",
  gamepad: "violet",
  heart: "blue",
  train: "blue",
  bolt: "neutral",
  bag: "violet",
  card: "neutral",
  house: "neutral",
  pulse: "green",
  gift: "violet",
  dumbbell: "neutral",
  wallet: "green",
  laptop: "blue",
  percent: "neutral",
  refund: "teal",
  briefcase: "neutral",
  tag: "neutral",
};

export function categoryIconTint(icon: CategoryIconKey): CategoryTint {
  return TINT_BY_ICON[icon] ?? "neutral";
}

// #199: the picker's swatches, in the mockup's order, with the names a screen reader hears. The five first-named tints
// keep their names; clay, gold, sky, indigo and pink are the mockup's added colours.
export const CATEGORY_TINT_SWATCHES: ReadonlyArray<{ tint: CategoryTint; label: string }> = [
  { tint: "neutral", label: "Grey" },
  { tint: "clay", label: "Clay" },
  { tint: "gold", label: "Gold" },
  { tint: "green", label: "Green" },
  { tint: "teal", label: "Teal" },
  { tint: "sky", label: "Sky" },
  { tint: "blue", label: "Blue" },
  { tint: "indigo", label: "Indigo" },
  { tint: "violet", label: "Violet" },
  { tint: "pink", label: "Pink" },
];

export function isCategoryTint(value: unknown): value is CategoryTint {
  return typeof value === "string" && (CATEGORY_TINTS as readonly string[]).includes(value);
}

// The tint field of a category form. Absent (undefined) means the owner did not touch the colour: nothing is written.
// Empty means "no colour of its own" (null). A key is kept; anything else is refused.
export function parseCategoryTintField(value: unknown): { ok: true; value: CategoryTint | null | undefined } | { ok: false } {
  if (value === undefined) return { ok: true, value: undefined };
  if (value === null || value === "") return { ok: true, value: null };
  return isCategoryTint(value) ? { ok: true, value } : { ok: false };
}

// The colour a category shows: the colour it stores when the owner chose one (#199), else its icon's fixed colour.
export function categoryTintFor(category: { icon: string | null; name: string; tint?: CategoryTint | null }): CategoryTint {
  return category.tint ?? categoryIconTint(categoryIconFor(category));
}

// The colour of a category in two layers (#194 decision 24): its own when the owner chose one, else its parent's. A
// top-level category has no parent and shows its own.
export function inheritedCategoryTint(
  category: { icon: string | null; name: string; tint?: CategoryTint | null },
  parent: { icon: string | null; name: string; tint?: CategoryTint | null } | null,
): CategoryTint {
  return category.tint ?? categoryTintFor(parent ?? category);
}
