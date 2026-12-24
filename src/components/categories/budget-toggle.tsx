"use client";

import { createContext, useId, useState, type ReactNode } from "react";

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
  children,
}: {
  valueText: string;
  valueMuted: boolean;
  openLabel: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const panelId = useId();

  return (
    <div className="cat-budget-toggle">
      <div className="cat-drawer-row">
        <span className="cat-drawer-row-label">Monthly budget</span>
        <span className="cat-drawer-row-value" data-muted={valueMuted ? "true" : undefined}>{valueText}</span>
        <button
          aria-controls={panelId}
          aria-expanded={open}
          className="cat-budget-toggle-button"
          onClick={() => setOpen((value) => !value)}
          type="button"
        >
          {openLabel}
        </button>
      </div>
      <div hidden={!open} id={panelId}>
        <BudgetCloseContext value={() => setOpen(false)}>{open ? children : null}</BudgetCloseContext>
      </div>
    </div>
  );
}
