"use client";

import { useId, useState, type ReactNode } from "react";

// The drawer's Monthly budget row (#128): the current value, and a button that opens the budget form below it.
// The form mounts only while open, so each opening starts from the saved budget.
export function BudgetToggle({
  valueText,
  valueMuted,
  openLabel,
  closeLabel,
  children,
}: {
  valueText: string;
  valueMuted: boolean;
  openLabel: string;
  closeLabel: string;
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
          {open ? closeLabel : openLabel}
        </button>
      </div>
      <div hidden={!open} id={panelId}>{open ? children : null}</div>
    </div>
  );
}
