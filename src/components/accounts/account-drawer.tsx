"use client";

import { useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { Drawer } from "@/components/ui/drawer";
import { formDiffersFromServerValues } from "@/lib/forms/draft-snapshot";

const DISCARD_MESSAGE = "Discard your unsaved changes and continue?";

// The account drawer (#136): the shared drawer over the Accounts list. Its open state comes from the URL (?selected or
// ?create), so a row, the close control and Back are plain links and a reload keeps it. Escape, the close control and a
// scrim click close it the same way, and a form with unsaved changes is confirmed first (MasterDetailFrame marks it).
function hasUnsavedDraft(): boolean {
  const frame = document.querySelector(".accounts-frame");
  if (!frame) return false;
  return Array.from(frame.querySelectorAll<HTMLFormElement>("form[data-draft-guard='true']"))
    .some((form) => !form.closest("[data-draft-ignore='true']") && (form.dataset.draftDirty === "true" || formDiffersFromServerValues(form)));
}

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

  // Returning false keeps the drawer open (the shared drawer then shows it again). A form counts as dirty when its values
  // differ from the server render, so an edit typed before its guard hydrated still asks (#154), as MasterDetailFrame does.
  function requestClose(): boolean | void {
    if (hasUnsavedDraft() && !window.confirm(DISCARD_MESSAGE)) return false;
    router.push(closeHref, { scroll: false });
  }

  return (
    <Drawer leading={leading} onClose={requestClose} open={open} size={size} subtitle={subtitle} title={title}>
      {children}
    </Drawer>
  );
}
