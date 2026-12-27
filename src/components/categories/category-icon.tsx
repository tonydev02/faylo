import type { CategoryIconKey } from "@/lib/categories/icons";
import { categoryIconElement } from "@/lib/categories/icon-render";

// A category's icon. The glyph is decorative: the control that shows it carries the name (CATEGORY_ICON_LABELS).
export function CategoryIcon({ icon, className = "cat-tile-icon" }: { icon: CategoryIconKey; className?: string }) {
  return categoryIconElement(icon, className);
}
