"use client";

import { useId, useState, type ReactNode } from "react";

// A collapsible section (#127): a full-width button with aria-expanded and aria-controls. Collapsed by default
// unless defaultOpen is set. The panel stays in the DOM and is hidden, so aria-controls always resolves.
export function Disclosure({
  title,
  count,
  defaultOpen = false,
  children,
}: {
  title: string;
  count?: number;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const panelId = useId();

  return (
    <div className="app-disclosure">
      <button
        aria-controls={panelId}
        aria-expanded={open}
        className="app-disclosure-toggle"
        onClick={() => setOpen((value) => !value)}
        type="button"
      >
        <span>{count === undefined ? title : `${title} (${count})`}</span>
        <svg aria-hidden="true" className="app-disclosure-chevron" fill="none" focusable="false" height="16" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" viewBox="0 0 24 24" width="16">
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      <div className="app-disclosure-panel" hidden={!open} id={panelId}>{children}</div>
    </div>
  );
}
