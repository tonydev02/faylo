// #129: category icons. A category shows the icon the owner saved; with none saved, the icon is picked from the current
// name. The rule is pure and deterministic: the same name always gives the same icon. The stored key set here must match
// the categories_icon_known check in the migration that added the column.

export const CATEGORY_ICON_KEYS = [
  "fork", "cup", "basket", "gamepad", "heart", "train", "bolt", "bag", "card", "house",
  "pulse", "gift", "dumbbell", "wallet", "laptop", "percent", "refund", "briefcase", "tag",
] as const;

export type CategoryIconKey = (typeof CATEGORY_ICON_KEYS)[number];

export const CATEGORY_ICON_NEUTRAL: CategoryIconKey = "tag";

// Rules are checked in order and the first rule with a matching word wins. A keyword matches when a word of the name
// starts with it, so "rent" matches "Rent" but not "Current".
const NAME_RULES: ReadonlyArray<readonly [CategoryIconKey, readonly string[]]> = [
  ["pulse", ["health", "medical", "doctor", "pharmacy", "clinic", "dental"]],
  ["dumbbell", ["gym", "fitness", "sport"]],
  ["heart", ["family", "kids", "children", "pet"]],
  ["fork", ["dining", "dine", "restaurant", "food", "lunch", "dinner", "breakfast", "meal"]],
  ["cup", ["coffee", "cafe", "tea"]],
  ["basket", ["grocer", "supermarket", "market"]],
  ["gamepad", ["game", "entertain", "movie", "cinema", "hobby"]],
  ["train", ["transport", "train", "commut", "transit", "taxi", "fare"]],
  ["bolt", ["utilit", "electric", "power", "energy", "water"]],
  ["bag", ["shop", "cloth", "fashion"]],
  ["card", ["subscri", "software", "internet", "streaming", "phone"]],
  ["house", ["rent", "housing", "mortgage", "home"]],
  ["gift", ["gift", "present", "donation"]],
  ["wallet", ["salary", "wage", "paycheck", "bonus"]],
  ["laptop", ["freelanc", "consult", "computer", "laptop", "tech"]],
  ["briefcase", ["project", "work", "job", "business", "office"]],
  ["percent", ["interest", "dividend"]],
  ["refund", ["refund", "reimburse", "cashback", "rebate"]],
];

const WORD_SEPARATOR = /[^\p{L}\p{N}]+/u;

export function isCategoryIconKey(value: unknown): value is CategoryIconKey {
  return typeof value === "string" && (CATEGORY_ICON_KEYS as readonly string[]).includes(value);
}

export function defaultCategoryIcon(name: string): CategoryIconKey {
  const words = name.toLowerCase().split(WORD_SEPARATOR).filter((word) => word !== "");
  for (const [icon, keywords] of NAME_RULES) {
    if (words.some((word) => keywords.some((keyword) => word.startsWith(keyword)))) return icon;
  }
  return CATEGORY_ICON_NEUTRAL;
}

// The icon a category shows: its saved icon when it has one and it is still a known key, else the default for its name.
export function categoryIconFor(category: { name: string; icon: string | null }): CategoryIconKey {
  return isCategoryIconKey(category.icon) ? category.icon : defaultCategoryIcon(category.name);
}

// The icon field of a category form: empty (or absent) means no icon is saved, so the app derives one from the name.
export function parseCategoryIconField(value: unknown): { ok: true; value: CategoryIconKey | null } | { ok: false } {
  if (value === undefined || value === null || value === "") return { ok: true, value: null };
  return isCategoryIconKey(value) ? { ok: true, value } : { ok: false };
}
