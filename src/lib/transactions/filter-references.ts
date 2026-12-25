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

// Which reference the URL names that the owner does not have, for the alert's message. Null when all are known.
export function unknownFilterReferenceKind(ids: FilterReferenceIds, known: KnownFilterReferences): "category" | "account" | null {
  if (ids.categoryId !== "" && !known.categoryIds.has(ids.categoryId)) return "category";
  if (ids.accountId !== "" && !known.accountIds.has(ids.accountId)) return "account";
  return null;
}

// The alert for an unavailable category or account: it names the cause and the way out, unlike the date and search alert.
export function unavailableFilterMessage(kind: "category" | "account"): string {
  return `This ${kind} filter is no longer available. Remove it to see your transactions.`;
}

// Options for a Category or Account select: active items by name, then archived ones marked "(archived)". Archived items stay
// selectable so that older transactions can still be filtered by them.
export function filterOptionList(items: readonly { id: string; label: string; archived: boolean }[]): { id: string; label: string }[] {
  const byName = (a: { label: string }, b: { label: string }) => a.label.localeCompare(b.label);
  const active = items.filter((item) => !item.archived).sort(byName);
  const archived = items.filter((item) => item.archived).sort(byName);
  return [
    ...active.map((item) => ({ id: item.id, label: item.label })),
    ...archived.map((item) => ({ id: item.id, label: `${item.label} (archived)` })),
  ];
}
