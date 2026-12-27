// #144: the Categories tabs. The selected tab is part of the URL (?tab=income), so it survives a reload and a drawer
// close returns to it. Expenses is the default and has no URL value.
export const CATEGORY_TABS = ["expense", "income"] as const;

export type CategoryTab = (typeof CATEGORY_TABS)[number];

export function parseCategoryTab(value: string | null | undefined): CategoryTab {
  return value === "income" ? "income" : "expense";
}

// The query value for a tab, or null when the URL should not name it (the default tab).
export function categoryTabQuery(tab: CategoryTab): string | null {
  return tab === "income" ? "income" : null;
}

// The tab an arrow, Home or End key moves to, or null when the key does not move the selection.
export function nextCategoryTab(current: CategoryTab, key: string): CategoryTab | null {
  const other: CategoryTab = current === "expense" ? "income" : "expense";
  if (key === "ArrowRight" || key === "ArrowLeft") return other;
  if (key === "Home") return "expense";
  if (key === "End") return "income";
  return null;
}
