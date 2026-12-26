// The Default budgets page (#193) and its URLs. selected, open and notice are its whole state.
export const DEFAULT_BUDGETS_HREF = "/categories/defaults";

export type DefaultBudgetsNotice = "saved" | "removed" | "copied";

export function defaultBudgetsHref(options: { open?: readonly string[]; selectedId?: string | null; notice?: DefaultBudgetsNotice } = {}): string {
  const query = new URLSearchParams();
  if (options.open && options.open.length > 0) query.set("open", options.open.join(","));
  if (options.selectedId) query.set("selected", options.selectedId);
  if (options.notice) query.set("notice", options.notice);
  const text = query.toString();
  return text === "" ? DEFAULT_BUDGETS_HREF : `${DEFAULT_BUDGETS_HREF}?${text}`;
}

export function parseDefaultBudgetsNotice(value: string): DefaultBudgetsNotice | null {
  return value === "saved" || value === "removed" || value === "copied" ? value : null;
}
