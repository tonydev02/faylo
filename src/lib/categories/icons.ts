// #129: category icons. #198: the set is the mockup's Lucide-based list (172 keys: the 19 of #129, 143 of #198 and the ten account icons of #233). A category shows the icon the owner saved; with none saved, the icon is picked from the current
// name. The rule is pure and deterministic: the same name always gives the same icon. The stored key set here must match
// the categories_icon_known check (the newest migration that defines it); tests/category-icons.test.mjs enforces that.

export const CATEGORY_ICON_KEYS = [
  "fork", "cup", "basket", "gamepad", "heart", "train",
  "bolt", "bag", "card", "house", "pulse", "gift",
  "dumbbell", "wallet", "laptop", "percent", "refund", "briefcase",
  "tag", "activity", "apple", "award", "baby", "backpack",
  "badge-check", "bandage", "banknote", "bath", "bed", "bed-double",
  "beef", "beer", "bell", "bike", "bone", "book",
  "book-open", "bookmark", "bot", "brain", "bus", "calculator",
  "calendar", "camera", "car", "carrot", "cat", "chart-pie",
  "circle-dollar-sign", "clock", "cloud", "code", "coffee", "coins",
  "compass", "contact", "cookie", "credit-card", "croissant", "cross",
  "cup-soda", "dices", "dog", "droplet", "drum", "egg-fried",
  "ellipsis", "eye", "film", "flag", "flame", "flask-conical",
  "flower-2", "footprints", "fuel", "gem", "glasses", "globe",
  "graduation-cap", "guitar", "hammer", "hand-coins", "hand-heart", "handshake",
  "headphones", "heart-handshake", "heart-pulse", "hospital", "hotel", "ice-cream-cone",
  "key", "landmark", "leaf", "library", "lightbulb", "luggage",
  "map", "map-pin", "monitor", "moon", "mountain", "music",
  "notebook", "package", "paintbrush", "palette", "palmtree", "party-popper",
  "paw-print", "pen-tool", "pencil", "people", "piggy-bank", "pill",
  "pizza", "plane", "plug", "popcorn", "presentation", "printer",
  "receipt", "route", "salad", "sandwich", "scissors", "server",
  "ship", "shirt", "shopping-basket", "shopping-cart", "smartphone", "smile",
  "sofa", "soup", "sparkles", "spray-can", "star", "stethoscope",
  "store", "sun", "syringe", "tent", "thermometer", "ticket",
  "train-front", "tram-front", "trash-2", "trend", "trending-up", "trophy",
  "truck", "tv", "umbrella", "user", "user-round", "utensils-crossed",
  "volleyball", "washing-machine", "watch", "wifi", "wine", "zap",
  "vault", "wallet-cards", "smartphone-nfc", "japanese-yen", "dollar-sign", "euro",
  "bitcoin", "chart-candlestick", "shield", "target",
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
