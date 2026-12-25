"use client";

import { useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { Drawer } from "@/components/ui/drawer";

const DISCARD_MESSAGE = "Discard your unsaved changes and continue?";

// The account drawer (#136): the shared drawer over the Accounts list. Its open state comes from the URL (?selected or
// ?create), so a row, the close control and Back are plain links and a reload keeps it. Escape, the close control and a
// scrim click close it the same way, and a form with unsaved changes is confirmed first (MasterDetailFrame marks it).
export function AccountDrawer({
  open,
  title,
  subtitle,
  leading,
  size = "default",
  closeHref,
  children,
}: {
  open: boolean;
  title: string;
  subtitle?: string;
  leading?: ReactNode;
  size?: "default" | "form";
  closeHref: string;
  children: ReactNode;
}) {
  const router = useRouter();

  // Returning false keeps the drawer open (the shared drawer then shows it again).
  function requestClose(): boolean | void {
    const dirty = document.querySelector('.accounts-frame form[data-draft-dirty="true"]');
    if (dirty && !window.confirm(DISCARD_MESSAGE)) return false;
    router.push(closeHref, { scroll: false });
  }

  return (
    <Drawer leading={leading} onClose={requestClose} open={open} size={size} subtitle={subtitle} title={title}>
      {children}
    </Drawer>
  );
}
