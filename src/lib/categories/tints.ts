import type { CategoryIconKey } from "./icons.ts";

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
