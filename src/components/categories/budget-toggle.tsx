"use client";

import { createContext, useEffect, useId, useRef, useState, type ReactNode } from "react";

// The close action of the open budget form, for its Cancel button. A context, not a prop: the form is rendered by a
// server component, so a function cannot be passed to this client component as a prop.
export const BudgetCloseContext = createContext<(() => void) | null>(null);

// The drawer's Monthly budget row (#128): the current value, and a button that opens the budget form below it. The
// button keeps its label while the form is open (#152, as the mockup's Edit budget). The form mounts only while open, so
// each opening starts from the saved budget.
export function BudgetToggle({
  valueText,
  valueMuted,
  openLabel,
  hideButtonWhileOpen = false,
  meta,
  reset,
  children,
}: {
  valueText: string;
  valueMuted: boolean;
  openLabel: string;
  // A category's drawer hides its button while the form is open, as the mockup does (#200 B4).
  hideButtonWhileOpen?: boolean;
  // Where the amount comes from, and Reset to default (#192). Reset is shown only while the form is closed.
  meta?: ReactNode;
  reset?: ReactNode;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(false);

  // Opening the form focuses its amount; closing it returns focus to the button. Nothing moves on the first render.
  useEffect(() => {
    if (open) {
      panelRef.current?.querySelector<HTMLElement>("input:not([type=hidden])")?.focus();
    } else if (wasOpen.current) {
      buttonRef.current?.focus();
    }
    wasOpen.current = open;
  }, [open]);

  return (
    <div className="cat-budget-toggle">
      <div className="cat-drawer-row">
        <span className="cat-drawer-row-label">Monthly budget</span>
        <span className="cat-drawer-row-value" data-muted={valueMuted ? "true" : undefined}>{valueText}</span>
        <button
          aria-controls={panelId}
          aria-expanded={open}
          className="cat-budget-toggle-button"
          hidden={hideButtonWhileOpen && open}
          onClick={() => setOpen((value) => !value)}
          ref={buttonRef}
          type="button"
        >
          {openLabel}
        </button>
      </div>
      {meta}
      {!open && reset}
      <div hidden={!open} id={panelId} ref={panelRef}>
        <BudgetCloseContext value={() => setOpen(false)}>{open ? children : null}</BudgetCloseContext>
      </div>
    </div>
  );
}
