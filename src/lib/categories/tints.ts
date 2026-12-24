import type { CategoryIconKey } from "./icons.ts";

// #144: the tile tint of a category, one fixed tint per icon key. The five tints and their colours are the
// Categories mockup's (its data-tint values); the mapping is the mockup's sample categories. No amber or red.
export const CATEGORY_TINTS = ["green", "blue", "violet", "teal", "neutral"] as const;

export type CategoryTint = (typeof CATEGORY_TINTS)[number];

const TINT_BY_ICON: Record<CategoryIconKey, CategoryTint> = {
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
  return TINT_BY_ICON[icon];
}
