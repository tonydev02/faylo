"use client";

import { useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { Drawer } from "@/components/ui/drawer";

export const DISCARD_MESSAGE = "Discard your unsaved changes and continue?";

// True when a form in the transactions frame has changes that have not been saved (the draft guard's mark).
export function hasUnsavedTransactionDraft(): boolean {
  return document.querySelector('.transactions-frame form[data-draft-dirty="true"]') !== null;
}

// The transaction details drawer (#132): the shared drawer (a right drawer on desktop, a bottom sheet on phone). Its open
// state comes from the URL (?selected or ?create), so a row, a correction and a close are plain links and survive a reload.
// Escape, the close control and a scrim click all close it the same way, and a form with unsaved changes is confirmed first.
export function TransactionDrawer({
  open,
  title,
  kicker,
  leading,
  size = "default",
  closeHref,
  children,
}: {
  open: boolean;
  title: string;
  kicker?: string;
  leading?: ReactNode;
  size?: "default" | "form";
  closeHref: string;
  children: ReactNode;
}) {
  const router = useRouter();

  // MasterDetailFrame marks a form that has changed and not been saved. Closing discards it, so it asks first.
  // Returning false keeps the drawer open (the shared drawer then shows it again).
  function requestClose(): boolean | void {
    if (hasUnsavedTransactionDraft() && !window.confirm(DISCARD_MESSAGE)) return false;
    router.push(closeHref, { scroll: false });
  }

  return (
    <Drawer leading={leading} onClose={requestClose} open={open} size={size} subtitle={kicker} title={title}>
      {children}
    </Drawer>
  );
}
