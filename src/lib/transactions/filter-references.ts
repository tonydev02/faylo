// The category and account a Transactions URL names must belong to the owner. An unknown or malformed id is invalid,
// as a bad date range is: the page shows the invalid-filter alert and no list.
export type FilterReferenceIds = { categoryId: string; accountId: string };
export type KnownFilterReferences = { categoryIds: ReadonlySet<string>; accountIds: ReadonlySet<string> };

export function unknownFilterReference(ids: FilterReferenceIds, known: KnownFilterReferences): boolean {
  return (ids.categoryId !== "" && !known.categoryIds.has(ids.categoryId))
    || (ids.accountId !== "" && !known.accountIds.has(ids.accountId));
}

// The option and chip text for a category: a child category is shown under its parent.
export function filterCategoryLabel(category: { name: string; parentName: string | null }): string {
  return category.parentName ? `${category.parentName} · ${category.name}` : category.name;
}
