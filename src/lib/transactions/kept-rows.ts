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

  previous.forEach((item, index) => {
    if (!isKept(item)) return;
    const kept = { row: item.row, kept: true };
    // Insert before the next previously shown row that is still on the server's list, so the order holds.
    const anchor = previous.slice(index + 1).find((next) => freshIds.has(next.row.id));
    const position = anchor ? result.findIndex((candidate) => candidate.row.id === anchor.row.id) : result.length;
    result.splice(position, 0, kept);
  });
  return result;
}
