"use client";

import { createContext, createElement, useId, useRef, useState, type ReactNode } from "react";
import { disclosureHeadingTag } from "@/lib/ui/disclosure-heading";

// Folds the surrounding disclosure and returns focus to its toggle, for a Cancel inside the panel (#289).
export const DisclosureCloseContext = createContext<() => void>(() => {});

// A collapsible section (#127): a full-width button with aria-expanded and aria-controls, wrapped in a heading
// (headingLevel 2 to 6, default 3). Collapsed by default unless defaultOpen is set. The panel stays in the DOM and
// is hidden, so aria-controls always resolves.
export function Disclosure({
  title,
  count,
  defaultOpen = false,
  headingLevel = 3,
  className,
  children,
}: {
  title: string;
  count?: number;
  defaultOpen?: boolean;
  headingLevel?: 2 | 3 | 4 | 5 | 6;
  // Extra classes on the section, so a page can style its own disclosures (#144).
  className?: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const panelId = useId();
  const toggleRef = useRef<HTMLButtonElement>(null);

  // For a Cancel inside the panel (#289): the panel folds and focus goes back to the toggle.
  function close() {
    setOpen(false);
    toggleRef.current?.focus();
  }

  return (
    <div className={className ? `app-disclosure ${className}` : "app-disclosure"}>
      {createElement(disclosureHeadingTag(headingLevel), { className: "app-disclosure-heading" },
        <button
          aria-controls={panelId}
          aria-expanded={open}
          className="app-disclosure-toggle"
          onClick={() => setOpen((value) => !value)}
          ref={toggleRef}
          type="button"
        >
          <span>{title}</span>
          {count === undefined ? null : <span className="app-disclosure-count"> · {count}</span>}
          <svg aria-hidden="true" className="app-disclosure-chevron" fill="none" focusable="false" height="16" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" viewBox="0 0 24 24" width="16">
            <path d="m6 9 6 6 6-6" />
          </svg>
        </button>
      )}
      <div className="app-disclosure-panel" hidden={!open} id={panelId}><DisclosureCloseContext value={close}>{children}</DisclosureCloseContext></div>
    </div>
  );
}
