import type { ReactNode } from "react";

export type IconName = "mark" | "overview" | "activity" | "accounts" | "categories" | "insights" | "settings" | "arrow" | "plus" | "shield" | "spark" | "search" | "pencil" | "user" | "sidebar" | "chevrons" | "transfer" | "pie" | "cardcheck" | "sliders";

const iconPaths: Record<IconName, ReactNode> = {
  mark: (
    <>
      <path d="M5.5 14.2c0-4.4 3.1-7.3 8.8-9.4-.2 5.8-2.1 9.4-6.4 10.8" />
      <path d="M7 18.5c2.1-3.3 4.6-5.5 8.3-7.6" />
      <path d="M13.5 18.5h5" />
    </>
  ),
  overview: (
    <>
      <rect x="3.5" y="3.5" width="7" height="7" rx="1.8" />
      <rect x="13.5" y="3.5" width="7" height="4.5" rx="1.8" />
      <rect x="13.5" y="10.5" width="7" height="10" rx="1.8" />
      <rect x="3.5" y="13.5" width="7" height="7" rx="1.8" />
    </>
  ),
  activity: <path d="M3 12h4l2.2-6 4.2 12 2.2-6H21" />,
  accounts: (
    <>
      <rect x="3.5" y="5" width="17" height="14" rx="2.5" />
      <path d="M3.5 9h17M7.5 15h3" />
    </>
  ),
  categories: (
    <>
      <rect x="4" y="4" width="6" height="6" rx="1.5" />
      <rect x="14" y="4" width="6" height="6" rx="1.5" />
      <rect x="4" y="14" width="6" height="6" rx="1.5" />
      <rect x="14" y="14" width="6" height="6" rx="1.5" />
    </>
  ),
  insights: (
    <>
      <path d="M4 19.5V12m5 7.5V6m5 13.5v-5m5 5V9" />
      <path d="M2.5 20.5h19" />
    </>
  ),
  settings: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="m19.4 15 .1.1a1.7 1.7 0 0 1-2.4 2.4l-.1-.1a1.7 1.7 0 0 0-2.9 1.2v.2a1.7 1.7 0 0 1-3.4 0v-.2a1.7 1.7 0 0 0-2.9-1.2l-.1.1a1.7 1.7 0 0 1-2.4-2.4l.1-.1a1.7 1.7 0 0 0-1.2-2.9H4a1.7 1.7 0 0 1 0-3.4h.2a1.7 1.7 0 0 0 1.2-2.9l-.1-.1a1.7 1.7 0 0 1 2.4-2.4l.1.1a1.7 1.7 0 0 0 2.9-1.2V2a1.7 1.7 0 0 1 3.4 0v.2a1.7 1.7 0 0 0 2.9 1.2l.1-.1a1.7 1.7 0 0 1 2.4 2.4l-.1.1a1.7 1.7 0 0 0 1.2 2.9h.2a1.7 1.7 0 0 1 0 3.4h-.2a1.7 1.7 0 0 0-1.2 2.9Z" />
    </>
  ),
  arrow: <path d="M5 12h14m-6-6 6 6-6 6" />,
  plus: <path d="M12 5v14m-7-7h14" />,
  shield: (
    <>
      <path d="M12 3.5 19 6v5.3c0 4.2-2.9 7.4-7 9.2-4.1-1.8-7-5-7-9.2V6l7-2.5Z" />
      <path d="m9 12 2 2 4-4" />
    </>
  ),
  search: (
    <>
      <circle cx="10.5" cy="10.5" r="6.5" />
      <path d="m15.5 15.5 5 5" />
    </>
  ),
  pencil: (
    <>
      <path d="M4.5 19.5h4L19 9l-4-4L4.5 15.5z" />
      <path d="m13.5 6.5 4 4" />
    </>
  ),
  user: (
    <>
      <circle cx="12" cy="8.5" r="3.75" />
      <path d="M4.5 20.5c.9-3.6 3.9-5.8 7.5-5.8s6.6 2.2 7.5 5.8" />
    </>
  ),
  // The sidebar toggle's panel: the arrow points left, as the mockup's expanded footer shows.
  sidebar: (
    <>
      <rect x="2.5" y="3.5" width="19" height="17" rx="3.25" />
      <path d="M8.5 4v16" />
      <path d="m16.5 9-3 3 3 3" />
    </>
  ),
  chevrons: <path d="M11 7l-5 5 5 5M18 7l-5 5 5 5" />,
  transfer: <path d="M3.5 7.5h16.8l-4-4M20.5 16.5H3.7l4 4" />,
  // Card settlement and balance adjustment event tiles on the Transactions list (the mockup's cardcheck and sliders).
  cardcheck: (
    <>
      <rect height="13" rx="2" width="18" x="3" y="6" />
      <path d="M3 10h18M7 15.5l1.6 1.6L12 13.7" />
    </>
  ),
  sliders: (
    <>
      <path d="M4 6h10m4 0h2M4 12h4m4 0h8M4 18h10m4 0h2" />
      <circle cx="16" cy="6" r="2" />
      <circle cx="10" cy="12" r="2" />
      <circle cx="16" cy="18" r="2" />
    </>
  ),
  pie: (
    <>
      <path d="M10 3.3A8.9 8.9 0 1 0 20.7 14H10z" />
      <path d="M14 3.25V10h6.75A8.95 8.95 0 0 0 14 3.25Z" />
    </>
  ),
  spark: (
    <>
      <path d="m12 3 1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3Z" />
      <path d="m19 15 .8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15Z" />
    </>
  ),
};

export function Icon({ name, className = "" }: { name: IconName; className?: string }) {
  return (
    <svg
      aria-hidden="true"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="1.7"
      viewBox="0 0 24 24"
    >
      {iconPaths[name]}
    </svg>
  );
}
