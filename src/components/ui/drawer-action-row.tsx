import type { ReactNode } from "react";

// The action row of a form in the shared drawer (#133, P-012): right-aligned, Cancel then the primary action, both 44px.
// On the phone sheet both stretch, and the row stays at the bottom of the sheet so Save is always on screen (P-013).
// Styled by .transaction-drawer-actions in globals.css.
export function DrawerActionRow({ children }: { children: ReactNode }) {
  return <div className="transaction-drawer-actions">{children}</div>;
}
