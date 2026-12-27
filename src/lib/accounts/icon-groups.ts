import { CATEGORY_ICON_GROUPS, type CategoryIconGroup } from "../categories/icon-groups.ts";
import type { CategoryIconKey } from "../categories/icons.ts";

// The groups of the account picker (#233): the category groups with "Accounts & money" first and no "Most used". The icons
// that Categories lists only under "Most used" join their nearest group here, so every icon can still be picked.
export const ACCOUNT_ICON_FIRST_GROUP = "money";

const FORMER_MOST_USED: Readonly<Record<string, readonly CategoryIconKey[]>> = {
  food: ["fork", "coffee"],
  home: ["house", "card"],
  shopping: ["bag"],
  transport: ["train"],
  travel: ["plane"],
  health: ["pulse"],
  fun: ["gamepad"],
  learning: ["book"],
  people: ["heart"],
};

const groups = CATEGORY_ICON_GROUPS.filter((group) => group.id !== "most");

export const ACCOUNT_ICON_GROUPS: readonly CategoryIconGroup[] = [
  ...groups.filter((group) => group.id === ACCOUNT_ICON_FIRST_GROUP),
  ...groups.filter((group) => group.id !== ACCOUNT_ICON_FIRST_GROUP)
    .map((group) => ({ ...group, icons: [...group.icons, ...(FORMER_MOST_USED[group.id] ?? [])] })),
];
