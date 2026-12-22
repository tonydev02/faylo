"use client";

import { useEffect, useId, useRef, type MouseEvent, type ReactNode, type SyntheticEvent } from "react";
import { isPointOutsideRect, nextTrappedFocusIndex } from "@/lib/ui/focus-trap";

// One shared drawer (#127): a right drawer on desktop and a bottom sheet on phones (see .app-drawer in globals.css).
// Built on the native modal <dialog>. The component adds what the browser does not give us: a Tab trap, focus
// return to the opener, scroll lock, and a scrim click that closes. The parent owns `open` and closes it in onClose.
// Children mount only while open, so a form starts empty each time the drawer opens.
const FOCUSABLE = "a[href], button, input:not([type='hidden']), select, textarea, summary, [tabindex]";

function focusableWithin(container: HTMLElement): HTMLElement[] {
  return [...container.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((element) => (
    element.tabIndex >= 0 && !element.matches(":disabled") && element.getClientRects().length > 0
  ));
}

export function Drawer({
  open,
  onClose,
  title,
  size = "default",
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  size?: "default" | "form";
  children: ReactNode;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const onCloseRef = useRef(onClose);
  const titleId = useId();

  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!open || !dialog) return;
    // A const copy keeps the narrowing inside the function declaration below.
    const activeDialog: HTMLDialogElement = dialog;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (!dialog.open) dialog.showModal();
    headingRef.current?.focus({ preventScroll: true });
    const previousOverflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";

    function trapTab(event: KeyboardEvent) {
      if (event.key !== "Tab") return;
      const focusable = focusableWithin(activeDialog);
      const index = focusable.indexOf(document.activeElement as HTMLElement);
      const target = nextTrappedFocusIndex(focusable.length, index, event.shiftKey);
      if (target === null) return;
      event.preventDefault();
      focusable[target].focus();
    }

    document.addEventListener("keydown", trapTab, true);
    return () => {
      document.removeEventListener("keydown", trapTab, true);
      document.documentElement.style.overflow = previousOverflow;
      if (activeDialog.open) activeDialog.close();
      opener?.focus({ preventScroll: true });
    };
  }, [open]);

  function handleCancel(event: SyntheticEvent<HTMLDialogElement>) {
    // Escape: the browser would close the dialog itself; the parent decides instead.
    event.preventDefault();
    onCloseRef.current();
  }

  function handleClick(event: MouseEvent<HTMLDialogElement>) {
    // A click on the dialog element itself (not a child) that lands outside its box is a scrim click.
    // Keyboard-activated clicks report 0,0 and target a child, so the target check keeps them from closing.
    if (event.target !== event.currentTarget) return;
    if (isPointOutsideRect(event.currentTarget.getBoundingClientRect(), event.clientX, event.clientY)) onCloseRef.current();
  }

  return (
    <dialog
      aria-labelledby={titleId}
      aria-modal="true"
      className={size === "form" ? "app-drawer app-drawer-form" : "app-drawer"}
      onCancel={handleCancel}
      onClick={handleClick}
      ref={dialogRef}
      role="dialog"
    >
      <div className="app-drawer-head">
        <h2 id={titleId} ref={headingRef} tabIndex={-1}>{title}</h2>
        <button aria-label="Close" className="app-drawer-close" onClick={() => onCloseRef.current()} type="button"><span aria-hidden="true">×</span></button>
      </div>
      <div className="app-drawer-body">{open ? children : null}</div>
    </dialog>
  );
}
