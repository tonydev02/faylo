import { STARTING_SET } from "./starting-set.ts";
import type { CategorySetupEntry } from "./structure.ts";

// #202: where each existing category goes when the owner sets up the two-layer categories. Pure and deterministic: the same
// categories always give the same proposal. The owner can change every choice on the screen; the database decides what is valid.
export type SetupCategory = {
  id: string;
  name: string;
  kind: "expense" | "income";
  archived: boolean;
  // A legacy category with subcategories of its own.
  hasChildren: boolean;
  // Read for archived categories only (the database refuses to keep an archived category that has budgets). False otherwise.
  archivedWithBudget: boolean;
};

// "merge": its transactions and budgets go to a starting subcategory and the old category is archived.
// "keep": the category itself becomes a subcategory of a starting category, with its own name.
export type SetupDestination =
  | { action: "merge"; parent: string; subcategory: string }
  | { action: "keep"; parent: string };

export type SetupMatch = "parent" | "exact" | "keyword" | "none";
// mixed: the parents a joined name ("Travel & gifts") could belong to, when its parts match more than one. Empty otherwise.
// partial: a part of a joined name ("Family & Hometown") matched nothing.
export type SetupProposal = { categoryId: string; destination: SetupDestination; match: SetupMatch; mixed: string[]; partial: boolean };

type Kind = SetupCategory["kind"];
type Rule = readonly [parent: string, subcategory: string, keywords: readonly string[]];

// Rules are read from the top and the first rule with a matching keyword wins, so the order is part of the rules. A keyword
// is one or more words that must follow each other in the name. A word ending in * matches any word that starts with it.
const EXPENSE_RULES: readonly Rule[] = [
  ["Entertainment", "Sports & Activities", ["water sport*"]],
  ["Food & Drinks", "Lunch", ["school lunch*"]],
  ["Transport", "Business Transport", ["business trip*", "business transport*", "business travel", "work travel"]],
  ["Food & Drinks", "Other Food & Drinks", ["food delivery", "uber eats", "takeaway*", "takeout*", "food drink*"]],
  ["Travel", "Food & Drinks", ["travel food", "travel meal*"]],
  ["Travel", "Shopping", ["travel shopping", "souvenir*", "duty free"]],
  ["Travel", "Local Transport", ["travel transport*", "local transport*"]],
  ["Travel", "Tickets & Activities", ["travel ticket*", "travel activit*", "tour", "tours", "sightsee*"]],
  ["Travel", "Flights", ["flight*", "airline*", "airfare*"]],
  ["Travel", "Accommodation", ["hotel*", "hostel*", "airbnb", "accommodation*", "lodging"]],
  ["Family & Support", "Family Allowance", ["family allowance*", "pocket money", "remittance*"]],
  ["Family & Support", "Family Purchases", ["family purchase*", "family shopping", "family gift*"]],
  ["Family & Support", "Other Support", ["family", "parent", "parents", "kid", "kids", "child*", "baby", "daycare", "nursery", "donation*", "charit*"]],
  ["Shopping", "Gifts", ["gift*", "present", "presents"]],
  ["Transport", "Private Transport", ["taxi*", "cab", "uber", "car", "cars", "parking", "toll", "tolls", "gas station*", "gasoline", "petrol", "fuel", "motorbike*", "motorcycle*", "bicycle*", "bike", "bikes"]],
  ["Housing & Utilities", "Rent", ["rent", "mortgage"]],
  ["Housing & Utilities", "Water", ["water"]],
  ["Housing & Utilities", "Gas", ["gas"]],
  ["Housing & Utilities", "Electricity", ["electric", "electricity", "power bill*", "energy bill*"]],
  ["Housing & Utilities", "Internet", ["internet", "wifi", "wi fi", "broadband"]],
  ["Housing & Utilities", "Phone Bill", ["phone", "phones", "sim", "cellphone*", "mobile bill*", "mobile plan*"]],
  ["Lifestyle", "Hair & Grooming", ["hair*", "barber*", "salon", "groom*", "nails", "beauty"]],
  ["Lifestyle", "Dating", ["dating", "date", "dates"]],
  ["Lifestyle", "Fitness", ["gym*", "fitness", "yoga", "pilates", "workout*"]],
  ["Healthcare", "Health Checkups", ["checkup*", "check up*", "screening*"]],
  ["Shopping", "Daily Essentials", ["drugstore*", "essential*", "necessit*"]],
  ["Healthcare", "Medicine", ["medicine*", "medication*", "pharmac*", "prescription*"]],
  ["Healthcare", "Supplements", ["supplement*", "vitamin*", "protein"]],
  ["Healthcare", "Medical & Dental", ["doctor*", "dentist*", "dental", "hospital*", "clinic*", "medical"]],
  ["Healthcare", "Other Healthcare", ["health*"]],
  ["Education", "Certifications", ["certif*", "exam", "exams"]],
  ["Education", "Courses", ["course*", "class", "classes", "lesson*", "tuition", "school*", "seminar*", "workshop*", "training"]],
  ["Education", "Books", ["book", "books", "ebook*", "magazine*", "manga"]],
  ["Education", "Other Education", ["educat*", "study", "studies", "learning"]],
  ["Subscriptions", "AI Tools", ["ai", "chatgpt", "claude", "copilot"]],
  ["Subscriptions", "Streaming", ["streaming", "netflix", "spotify", "youtube"]],
  ["Subscriptions", "Software & Cloud", ["software", "cloud", "icloud", "app", "apps", "hosting", "vpn"]],
  ["Subscriptions", "Other Subscriptions", ["subscri*", "membership*"]],
  ["Transport", "Commuting", ["commut*", "train", "trains", "subway*", "metro", "bus", "buses", "tram", "transit"]],
  ["Transport", "Other Transport", ["transport*", "fare", "fares"]],
  ["Food & Drinks", "Groceries & Cooking", ["grocer*", "supermarket*", "cooking", "ingredient*"]],
  ["Food & Drinks", "Breakfast", ["breakfast*"]],
  ["Food & Drinks", "Lunch", ["lunch*", "brunch"]],
  ["Food & Drinks", "Dinner", ["dinner*", "dining", "dine out", "eating out", "restaurant*"]],
  ["Food & Drinks", "Drinks & Cafés", ["coffee*", "cafe", "cafes", "tea", "drink", "drinks", "beverage*"]],
  ["Food & Drinks", "Snacks & Convenience Food", ["snack*", "convenience", "konbini", "fast food", "dessert*", "sweets", "bakery"]],
  ["Food & Drinks", "Other Food & Drinks", ["food*", "meal", "meals"]],
  ["Entertainment", "Games & Top-ups", ["game", "games", "gaming", "top up*", "topup*"]],
  ["Entertainment", "Tickets & Events", ["ticket*", "event*", "concert*", "movie*", "cinema*", "theater*", "theatre*", "museum*", "festival*"]],
  ["Entertainment", "Sports & Activities", ["sport*", "golf", "football", "soccer", "tennis", "swimming", "skiing", "hiking", "bowling", "activit*"]],
  ["Entertainment", "Nightlife", ["nightlife", "bar", "bars", "pub", "pubs", "alcohol", "karaoke", "clubbing"]],
  ["Entertainment", "Other Entertainment", ["entertain*", "hobby", "hobbies", "leisure", "fun"]],
  ["Travel", "Other Travel", ["travel*", "trip", "trips", "vacation*", "holiday*"]],
  ["Shopping", "Clothing & Accessories", ["cloth*", "fashion", "shoe*", "accessor*", "bag", "bags"]],
  ["Shopping", "Electronics", ["electronic*", "gadget*", "computer*", "laptop*", "tech"]],
  ["Shopping", "Personal Care", ["personal care", "cosmetic*", "skincare", "skin care", "toiletr*", "makeup"]],
  ["Shopping", "Household Supplies", ["household*", "cleaning", "home suppl*", "furniture"]],
  ["Housing & Utilities", "Other Housing & Utilities", ["utilit*", "bill", "bills", "housing", "house", "home", "repair*"]],
  ["Housing & Utilities", "Phone Bill", ["mobile"]],
  ["Shopping", "Other Shopping", ["shop*", "purchase*", "other", "others", "misc*", "general", "uncategori*"]],
  ["Lifestyle", "Other Lifestyle", ["lifestyle", "personal"]],
];

const INCOME_RULES: readonly Rule[] = [
  ["Side Income", "Freelancing", ["freelanc*", "consult*", "contract*", "gig", "gigs"]],
  ["Side Income", "Other Side Income", ["side", "part time"]],
  ["Investment Income", "Dividends", ["dividend*"]],
  ["Investment Income", "Interest", ["interest"]],
  ["Investment Income", "Other Investment Income", ["invest*", "stock*", "crypto*", "capital gain*", "trading", "rent", "rental"]],
  ["Employment", "Bonus", ["bonus*"]],
  ["Employment", "Allowances", ["allowance*", "stipend*"]],
  ["Employment", "Salary", ["salar*", "wage*", "pay", "paycheck*", "payroll"]],
  ["Employment", "Other Employment", ["employ*", "job", "jobs", "work", "overtime"]],
  ["Side Income", "Business Income", ["business", "sales"]],
  ["Other Income", "Gifts Received", ["gift*", "present", "presents"]],
  ["Other Income", "Miscellaneous Income", ["refund*", "reimburs*", "cashback", "rebate*", "other", "others", "misc*", "general", "uncategori*", "income"]],
];

const RULES: Record<Kind, readonly Rule[]> = { expense: EXPENSE_RULES, income: INCOME_RULES };

// Where a name that matches nothing goes.
const FALLBACK: Record<Kind, { parent: string; subcategory: string }> = {
  expense: { parent: "Shopping", subcategory: "Other Shopping" },
  income: { parent: "Other Income", subcategory: "Miscellaneous Income" },
};

// The words of a name: accents, capitals, punctuation and "and" do not count ("Drinks & Cafés" and "drinks and cafes" are equal).
export function nameWords(name: string): string[] {
  return name.normalize("NFKD").replace(/\p{M}+/gu, "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((word) => word !== "" && word !== "and");
}

function sameWords(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((word, index) => word === b[index]);
}

function hasKeyword(words: readonly string[], keyword: string): boolean {
  const parts = keyword.split(" ");
  return words.some((_, start) => start + parts.length <= words.length && parts.every((part, offset) => (
    part.endsWith("*") ? words[start + offset].startsWith(part.slice(0, -1)) : words[start + offset] === part
  )));
}

// The subcategory that catches the rest of a parent. It is the last one in the starting set for every parent.
function restOf(parent: { subcategories: readonly string[] }): string {
  return parent.subcategories[parent.subcategories.length - 1];
}

// No starting subcategory fits these. "Pet food" must not be read as food, so the category keeps its own name.
const PET_WORDS = new Set(["pet", "pets", "dog", "dogs", "cat", "cats", "vet"]);

// 1. a parent's name, 2. a subcategory's name, 3. the keyword rules. Null when nothing matches.
function matchName(name: string, kind: Kind): { parent: string; subcategory: string; match: SetupMatch } | null {
  const words = nameWords(name);
  if (words.length === 0) return null;
  const parents = STARTING_SET.filter((parent) => parent.kind === kind);
  for (const parent of parents) {
    if (sameWords(nameWords(parent.name), words)) return { parent: parent.name, subcategory: restOf(parent), match: "parent" };
  }
  for (const parent of parents) {
    for (const subcategory of parent.subcategories) {
      if (sameWords(nameWords(subcategory), words)) return { parent: parent.name, subcategory, match: "exact" };
    }
  }
  if (kind === "expense" && words.some((word) => PET_WORDS.has(word))) return null;
  for (const [parent, subcategory, keywords] of RULES[kind]) {
    if (keywords.some((keyword) => hasKeyword(words, keyword))) return { parent, subcategory, match: "keyword" };
  }
  return null;
}

const NAME_JOINERS = /[&+\/,]|\band\b/i;

// The parents that the parts of a joined name match, when they differ ("Travel & gifts": Travel and Shopping). Empty otherwise.
function mixedParents(name: string, kind: Kind): string[] {
  const parents = name.split(NAME_JOINERS).flatMap((part) => matchName(part, kind)?.parent ?? []);
  const unique = [...new Set(parents)];
  return unique.length > 1 ? unique : [];
}

// Whether a joined name has a part that matches nothing ("Family & Hometown": Hometown).
function hasUnmatchedPart(name: string, kind: Kind): boolean {
  const parts = name.split(NAME_JOINERS).filter((part) => nameWords(part).length > 0);
  return parts.length > 1 && parts.some((part) => matchName(part, kind) === null);
}

// What the owner saw, as text: ids, kinds, names and archived states. The page posts it back, and the server compares it with
// the categories as they are now, so a rename or an archive made in another tab is noticed (the database compares ids only).
export function setupFingerprint(categories: ReadonlyArray<Pick<SetupCategory, "id" | "name" | "kind" | "archived">>): string {
  return JSON.stringify([...categories]
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map((category) => [category.id, category.kind, category.name, category.archived]));
}

// The database compares names this way (capitals and outer spaces do not count), so the check here is the same.
const nameKey = (name: string) => name.trim().toLowerCase();

// Whether the database accepts this category as a subcategory of the parent with its own name.
export function canKeepUnder(category: SetupCategory, parentName: string): boolean {
  if (category.hasChildren || category.archivedWithBudget) return false;
  const parent = STARTING_SET.find((candidate) => candidate.name === parentName);
  return parent !== undefined && parent.kind === category.kind
    && !parent.subcategories.some((subcategory) => nameKey(subcategory) === nameKey(category.name));
}

// Expense before income, active before archived, then by name and id. The proposals keep this order.
export function orderSetupCategories<T extends SetupCategory>(categories: readonly T[]): T[] {
  return [...categories].sort((a, b) => (
    (a.kind === b.kind ? 0 : a.kind === "expense" ? -1 : 1)
    || Number(a.archived) - Number(b.archived)
    || a.name.localeCompare(b.name, "en")
    || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  ));
}

export function proposeCategorySetup(categories: readonly SetupCategory[]): SetupProposal[] {
  const kept = new Set<string>();
  return orderSetupCategories(categories).map((category): SetupProposal => {
    const found = matchName(category.name, category.kind);
    if (found) return { categoryId: category.id, destination: { action: "merge", parent: found.parent, subcategory: found.subcategory }, match: found.match, mixed: found.match === "keyword" ? mixedParents(category.name, category.kind) : [], partial: found.match === "keyword" && hasUnmatchedPart(category.name, category.kind) };
    const fallback = FALLBACK[category.kind];
    const key = `${category.kind}:${nameKey(category.name)}`;
    // Nothing matches: the category keeps its name, so its transactions stay together. A second category of the same name, or
    // one the database will not keep, goes to the "Other" subcategory instead.
    if (canKeepUnder(category, fallback.parent) && !kept.has(key)) {
      kept.add(key);
      return { categoryId: category.id, destination: { action: "keep", parent: fallback.parent }, match: "none", mixed: [], partial: false };
    }
    return { categoryId: category.id, destination: { action: "merge", ...fallback }, match: "none", mixed: [], partial: false };
  });
}

// A destination as a form value. "|" is in no name of the starting set.
export function destinationValue(destination: SetupDestination): string {
  return destination.action === "merge" ? `merge|${destination.parent}|${destination.subcategory}` : `keep|${destination.parent}`;
}

// Reads a form value. Only the starting set's own names are accepted.
export function parseDestination(value: unknown): SetupDestination | null {
  if (typeof value !== "string") return null;
  const [action, parentName, subcategory, ...rest] = value.split("|");
  const parent = STARTING_SET.find((candidate) => candidate.name === parentName);
  if (!parent || rest.length > 0) return null;
  if (action === "merge" && subcategory !== undefined && parent.subcategories.includes(subcategory)) return { action: "merge", parent: parent.name, subcategory };
  if (action === "keep" && subcategory === undefined) return { action: "keep", parent: parent.name };
  return null;
}

// The label of the choice that keeps the category's own name (#202, decision 1 of the owner questions). One constant to change.
export const KEEP_NAME_LABEL = "(keep name)";

// The choices for one category, in the order of the starting set. After each parent's subcategories comes the choice to keep
// the category's own name there, when the database allows it.
export function destinationOptions(category: SetupCategory): Array<{ value: string; label: string }> {
  return STARTING_SET.filter((parent) => parent.kind === category.kind).flatMap((parent) => [
    ...parent.subcategories.map((subcategory) => ({
      value: destinationValue({ action: "merge", parent: parent.name, subcategory }),
      label: `${parent.name} › ${subcategory}`,
    })),
    ...(canKeepUnder(category, parent.name)
      ? [{ value: destinationValue({ action: "keep", parent: parent.name }), label: `${parent.name} › ${category.name} ${KEEP_NAME_LABEL}` }]
      : []),
  ]);
}

export function setupEntry(categoryId: string, destination: SetupDestination): CategorySetupEntry {
  return destination.action === "merge"
    ? { categoryId, action: "merge", parent: destination.parent, subcategory: destination.subcategory }
    : { categoryId, action: "move", parent: destination.parent };
}

const CATEGORY_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CHOICE_PREFIX = "destination:";

// The submitted form as setup entries: one "destination:<category id>" field per category; other fields are ignored. Null when
// an id, a repeat or a destination is not valid. An empty list is valid: an owner with no categories can set up.
export function readSetupChoices(fields: Iterable<[string, unknown]>): CategorySetupEntry[] | null {
  const entries = new Map<string, CategorySetupEntry>();
  for (const [field, value] of fields) {
    if (!field.startsWith(CHOICE_PREFIX)) continue;
    const id = field.slice(CHOICE_PREFIX.length).toLowerCase();
    const destination = parseDestination(value);
    if (!CATEGORY_ID.test(id) || entries.has(id) || destination === null) return null;
    entries.set(id, setupEntry(id, destination));
  }
  return [...entries.values()];
}
