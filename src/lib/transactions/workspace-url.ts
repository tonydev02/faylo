export type TransactionWorkspaceState = {
  selected?: string;
  create?: string;
  editing?: boolean;
  notice?: string;
  fx?: string;
};

export function transactionWorkspaceHref(
  query: Record<string, string | string[] | undefined>,
  state: TransactionWorkspaceState,
): string {
  const params = new URLSearchParams();
  for (const key of ["q", "kind", "status", "from", "to", "page"] as const) {
    const value = query[key];
    if (typeof value === "string" && value !== "") params.set(key, value);
  }
  if (state.selected) params.set("selected", state.selected);
  if (state.create) params.set("create", state.create);
  if (state.editing) params.set("edit", "1");
  if (state.notice) params.set("notice", state.notice);
  if (state.fx) params.set("fx", state.fx);
  return `/transactions${params.size ? `?${params.toString()}` : ""}`;
}
