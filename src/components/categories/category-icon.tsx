import type { ReactNode } from "react";
import type { CategoryIconKey } from "@/lib/categories/icons";

// The icon set of the approved Categories mockup (its SVG symbols). The label is what a screen reader hears on a picker
// button; the glyph itself is decorative and always aria-hidden. #198 added 143 mockup keys to CATEGORY_ICON_KEYS whose
// glyphs are not drawn here yet: they show the generic tag glyph, and the picker offers only the drawn keys.
export const CATEGORY_ICON_LABELS: Partial<Record<CategoryIconKey, string>> = {
  fork: "Dining",
  cup: "Coffee",
  basket: "Groceries",
  gamepad: "Games",
  heart: "Family",
  train: "Transport",
  bolt: "Utilities",
  bag: "Shopping",
  card: "Subscriptions",
  house: "Home",
  pulse: "Health",
  gift: "Gifts",
  dumbbell: "Fitness",
  wallet: "Income",
  laptop: "Work",
  percent: "Interest",
  refund: "Refund",
  briefcase: "Business",
  tag: "General",
};

const GLYPHS: Partial<Record<CategoryIconKey, ReactNode>> = {
  fork: <path d="M6 3v6a3 3 0 0 0 3 3v9M6 3v5M9 3v5M16 21V3c-2 1.5-3 4-3 7.5 0 1.4 1 2.5 3 2.5" />,
  cup: <><path d="M5 9h11v5a5 5 0 0 1-5 5h-1a5 5 0 0 1-5-5z" /><path d="M16 11h2a2 2 0 0 1 0 4h-2M8 3v2M11 3v2" /></>,
  basket: <><path d="M3 10h18l-2 9H5z" /><path d="M8 10l4-6 4 6M9 14v2M12 14v2M15 14v2" /></>,
  gamepad: <><path d="M7 8h10a5 5 0 0 1 4.6 6.9l-.9 2.6a2 2 0 0 1-3.3.8L14 16h-4l-2.4 2.3a2 2 0 0 1-3.3-.8l-.9-2.6A5 5 0 0 1 7 8z" /><path d="M8 11v3M6.5 12.5h3M15.5 11.5h.01M17.5 13.5h.01" /></>,
  heart: <path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z" />,
  train: <><path d="M6 4h12v11a3 3 0 0 1-3 3H9a3 3 0 0 1-3-3z" /><path d="M6 10h12M9 18l-2 3M15 18l2 3M9 7h.01M15 7h.01" /></>,
  bolt: <path d="M13 3L5 14h6l-1 7 8-11h-6z" />,
  bag: <><path d="M5 8h14l-1 12H6z" /><path d="M9 8V6a3 3 0 0 1 6 0v2" /></>,
  card: <><path d="M3 7h18v10H3z" /><path d="M3 11h18M7 15h3" /></>,
  house: <path d="M4 11l8-7 8 7M6 10v10h12V10M10 20v-5h4v5" />,
  pulse: <path d="M3 12h4l2-5 4 10 2-5h6" />,
  gift: <><path d="M4 10h16v10H4zM3 7h18v3H3zM12 7v13" /><path d="M12 7c-2-3-5-3-5-1s5 1 5 1zM12 7c2-3 5-3 5-1s-5 1-5 1z" /></>,
  dumbbell: <path d="M6 7v10M18 7v10M3 9v6M21 9v6M6 12h12" />,
  wallet: <><rect height="13" rx="2" width="18" x="3" y="6" /><path d="M3 10h18M16 14.5h2" /></>,
  laptop: <><path d="M5 6h14v10H5z" /><path d="M3 19h18" /></>,
  percent: <><circle cx="7.5" cy="7.5" r="2.5" /><circle cx="16.5" cy="16.5" r="2.5" /><path d="M5 19L19 5" /></>,
  refund: <path d="M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3" />,
  briefcase: <><path d="M4 8h16v11H4z" /><path d="M9 8V5h6v3" /></>,
  tag: <><path d="M3 12V4h8l10 10-8 8z" /><circle cx="7.5" cy="8.5" r="1.2" /></>,
};

export function isDrawnCategoryIcon(icon: CategoryIconKey): boolean {
  return Object.hasOwn(GLYPHS, icon);
}

export function CategoryIcon({ icon, className = "cat-tile-icon" }: { icon: CategoryIconKey; className?: string }) {
  return (
    <svg aria-hidden="true" className={className} data-icon={icon} fill="none" focusable="false" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" viewBox="0 0 24 24">
      {GLYPHS[icon] ?? GLYPHS.tag}
    </svg>
  );
}
