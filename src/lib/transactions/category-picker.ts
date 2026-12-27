// The category picker of Add and Correct transaction (#201): which categories it offers, how they are grouped and filtered,
// and what it starts on. Pure, so it is unit tested; the component only draws it.
import { categoryIconFor, type CategoryIconKey } from "../categories/icons.ts";
import { parseStructureRefusal } from "../categories/structure.ts";
import { inheritedCategoryTint, type CategoryTint } from "../categories/tints.ts";
import { sortSubcategories } from "../categories/tree.ts";
import { categoryPath } from "./presentation.ts";

export type PickerCategory = {
  id: string;
  kind: "expense" | "income";
  name: string;
  parentId: string | null;
  archivedAt: string | null;
  icon: CategoryIconKey | null;
  tint: CategoryTint | null;
};

export type PickerOption = {
  id: string;
  name: string;
  parentName: string | null;
  // "Food & Drinks › Lunch": the text of the closed field and of a filtered row, and what the filter matches.
  path: string;
  icon: CategoryIconKey;
  tint: CategoryTint;
};

// heading is null only for a top-level category that a correction keeps (#227): it is an option itself.
export type PickerGroup = {
  id: string;
  heading: { name: string; icon: CategoryIconKey; tint: CategoryTint } | null;
  options: PickerOption[];
};

function toOption(category: PickerCategory, parent: PickerCategory | null): PickerOption {
  return {
    id: category.id,
    name: category.name,
    parentName: parent?.name ?? null,
    path: categoryPath(category.name, parent?.name ?? null),
    icon: categoryIconFor(category),
    tint: inheritedCategoryTint(category, parent),
  };
}

// Active categories of one kind, after the setup. Parents by name; subcategories by name with "Other …" last. A parent without
// active subcategories is not offered, because the database refuses it (#227). The one exception is savedCategoryId, the
// category of the transaction being corrected: a correction may keep it.
export function buildPickerGroups(
  categories: readonly PickerCategory[],
  kind: PickerCategory["kind"],
  savedCategoryId = "",
): PickerGroup[] {
  const active = categories.filter((category) => category.kind === kind && category.archivedAt === null);
  const parents = active.filter((category) => category.parentId === null).sort((left, right) => left.name.localeCompare(right.name));
  return parents.flatMap((parent): PickerGroup[] => {
    const subcategories = sortSubcategories(active.filter((category) => category.parentId === parent.id));
    if (subcategories.length === 0) {
      return parent.id === savedCategoryId ? [{ id: parent.id, heading: null, options: [toOption(parent, null)] }] : [];
    }
    return [{
      id: parent.id,
      heading: { name: parent.name, icon: categoryIconFor(parent), tint: inheritedCategoryTint(parent, null) },
      options: subcategories.map((subcategory) => toOption(subcategory, parent)),
    }];
  });
}

export function pickerOptions(groups: readonly PickerGroup[]): PickerOption[] {
  return groups.flatMap((group) => group.options);
}

// Capitals and Latin accents do not matter (#219): "cafe" finds "Drinks & Cafés", "di lai" finds "Đi lại". Japanese voiced marks do.
const searchable = (text: string) => text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replaceAll("đ", "d");

export function filterPickerOptions(groups: readonly PickerGroup[], query: string): PickerOption[] {
  const needle = searchable(query.trim());
  const options = pickerOptions(groups);
  return needle === "" ? options : options.filter((option) => searchable(option.path).includes(needle));
}

// What the picker starts on. A saved category it cannot offer is not kept: the hint says why and asks for another one.
export function initialPickerValue(
  categories: readonly PickerCategory[],
  groups: readonly PickerGroup[],
  categoryId: string,
): { categoryId: string; hint: string | null } {
  if (categoryId === "") return { categoryId: "", hint: null };
  if (pickerOptions(groups).some((option) => option.id === categoryId)) return { categoryId, hint: null };
  const saved = categories.find((category) => category.id === categoryId);
  if (!saved) return { categoryId: "", hint: null };
  if (saved.archivedAt !== null) {
    const parent = categories.find((category) => category.id === saved.parentId);
    return { categoryId: "", hint: `${categoryPath(saved.name, parent?.name ?? null)} is archived. Choose another category.` };
  }
  if (groups.some((group) => group.id === categoryId && group.heading !== null)) {
    return { categoryId: "", hint: `${saved.name} has subcategories now. Choose one of them.` };
  }
  return { categoryId: "", hint: null };
}

// The text for the database's refusal of a top-level category (#198, #227). Null for any other error.
export function transactionCategoryRefusal(error: { code?: unknown; message?: unknown; details?: unknown }): string | null {
  const refusal = parseStructureRefusal(error);
  if (refusal?.kind !== "transaction_category") return null;
  return refusal.reason === "category_has_subcategories"
    ? "This category now has subcategories. Reload the page, then choose one of them."
    : "This category has no active subcategories. Add one in Categories, or choose another category.";
}
