// Client-side memory of rows the owner resolved from the Missing JPY conversion list.
// A resolved row leaves the server's filtered results, so the list keeps it in its place until the
// owner leaves the list or reloads the page. Nothing here is stored: a reload starts with no kept rows.

export type ShownItem<T extends { id: string }> = { row: T; kept: boolean };

export function shownItems<T extends { id: string }>(rows: T[]): ShownItem<T>[] {
  return rows.map((row) => ({ row, kept: false }));
}

// `previous` is what the list showed last. `fresh` is what the server returned now.
// `resolvedId` is the row the owner just resolved (from the redirect), and is kept only when it was
// showing before, is not an already-kept row, and the server no longer returns it.
export function mergeKeptRows<T extends { id: string }>(
  previous: ShownItem<T>[],
  fresh: T[],
  resolvedId: string | null,
): ShownItem<T>[] {
  const freshIds = new Set(fresh.map((row) => row.id));
  const isKept = (item: ShownItem<T>) => !freshIds.has(item.row.id)
    && (item.kept || (item.row.id === resolvedId));
  const result: ShownItem<T>[] = fresh.map((row) => ({ row, kept: false }));

  // Walk the previous list in order. A kept row goes right after the nearest preceding row the server still
  // returns (or first when there is none), so rows shifted in from the next page always come after it.
  // Adjacent kept rows keep their order because each one is placed after the one before it.
  let anchor = -1;
  for (const item of previous) {
    if (freshIds.has(item.row.id)) {
      anchor = result.findIndex((candidate) => candidate.row.id === item.row.id);
      continue;
    }
    if (!isKept(item)) continue;
    anchor += 1;
    result.splice(anchor, 0, { row: item.row, kept: true });
  }
  return result;
}
