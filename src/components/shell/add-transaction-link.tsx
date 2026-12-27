"use client";

import Link, { useLinkStatus } from "next/link";
import { useEffect, useRef } from "react";
import { Icon } from "@/components/shell/icons";
import { ADD_TRANSACTION_CLASS } from "@/components/shell/top-bar-classes";
import { isAddTransactionShortcut } from "@/lib/shell/add-shortcut";

// While the route loads, the plus becomes a static 14px ring inside the same 16px box, so the label and the layout stay put.
function AddGlyph() {
  const { pending } = useLinkStatus();
  if (!pending) return <Icon className="size-4 text-mint" name="plus" />;
  return (
    <span aria-hidden="true" className="flex size-4 items-center justify-center">
      <span className="size-3.5 rounded-full border-2 border-mint border-r-transparent" />
    </span>
  );
}

// Alt+N follows the same link, so the unsaved-changes guard that handles a click also handles the shortcut.
function isEditableTarget(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
}

export function AddTransactionLink({ href }: { href: string }) {
  const linkRef = useRef<HTMLAnchorElement>(null);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const dialogOpen = document.querySelector("dialog[open]") !== null;
      if (!isAddTransactionShortcut(event, { dialogOpen, editableTarget: isEditableTarget(event.target) })) return;
      event.preventDefault();
      linkRef.current?.click();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <Link
      aria-keyshortcuts="Alt+N"
      aria-label="Add transaction"
      className={ADD_TRANSACTION_CLASS}
      data-confirm-discard="true"
      href={href}
      ref={linkRef}
      scroll={false}
    >
      <AddGlyph />
      <span className="hidden sm:inline">Add transaction</span>
      <span className="sm:hidden">Add</span>
    </Link>
  );
}
