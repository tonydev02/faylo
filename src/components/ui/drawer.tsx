"use client";

import { Fragment, useEffect, useId, useRef, type MouseEvent, type PointerEvent, type ReactNode, type SyntheticEvent } from "react";
import { pickFocusReturnTarget } from "@/lib/ui/focus-return";
import { createScrollLock, type ScrollLock } from "@/lib/ui/scroll-lock";
import { isPointOutsideRect, nextTrappedFocusIndex } from "@/lib/ui/focus-trap";

// One shared drawer (#127): a right drawer on desktop and a bottom sheet on phones (see .app-drawer in globals.css).
// Built on the native modal <dialog>. The component adds what the browser does not give us: a Tab trap, focus
// return to the opener, a shared scroll lock, and scrim clicks. The parent owns `open`; Escape and any native close
// call onClose so the parent resyncs. Children mount only while open, so a form starts empty each time.
const FOCUSABLE = "a[href], button, input:not([type='hidden']), select, textarea, summary, [contenteditable='true'], [tabindex]";

// Content of a closed <details> cannot take focus, though a browser may still lay it out, so the trap must skip it.
function insideClosedDisclosure(element: HTMLElement): boolean {
  const details = element.closest("details");
  return details !== null && !details.open && !element.closest("summary");
}

function focusableWithin(container: HTMLElement): HTMLElement[] {
  return [...container.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((element) => (
    (element.tabIndex >= 0 || element.isContentEditable)
    && !element.matches(":disabled")
    && !insideClosedDisclosure(element)
    && getComputedStyle(element).visibility !== "hidden"
    && element.getClientRects().length > 0
  ));
}

// Shared by every drawer on the page, so stacked or sibling drawers release the page scroll only once.
let documentScrollLock: ScrollLock | null = null;

// Exported so Settings and the phone sheets hold the same lock: stacked layers release the page scroll only once.
export function lockDocumentScroll() {
  documentScrollLock ??= createScrollLock(document.documentElement);
  documentScrollLock.lock();
}

export function unlockDocumentScroll() {
  documentScrollLock?.unlock();
}

// Safari does not focus a button on click, so the last pressed control is remembered for focus return.
let lastPressedControl: HTMLElement | null = null;
let pressTrackerInstalled = false;

function trackPressedControls() {
  if (pressTrackerInstalled) return;
  pressTrackerInstalled = true;
  document.addEventListener("pointerdown", (event) => {
    const target = event.target;
    lastPressedControl = target instanceof Element ? target.closest<HTMLElement>(FOCUSABLE) : null;
  }, true);
}

export function Drawer({
  open,
  onClose,
  title,
  size = "default",
  leading,
  subtitle,
  children,
}: {
  open: boolean;
  // Returns false when the parent keeps the drawer open (for example, after a declined discard). A native close that
  // the parent declines is shown again; see handleNativeClose.
  onClose: () => boolean | void;
  title: string;
  size?: "default" | "form";
  // Optional content before the title, such as a category's icon (#129).
  leading?: ReactNode;
  // Optional line under the title, such as "Expense · December 2026" (#144).
  subtitle?: ReactNode;
  children: ReactNode;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const onCloseRef = useRef(onClose);
  const openRef = useRef(false);
  const pressedOnBackdropRef = useRef(false);
  const titleId = useId();

  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    trackPressedControls();
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!open || !dialog) return;
    const activeDialog: HTMLDialogElement = dialog;
    const opener = pickFocusReturnTarget<Element>(document.activeElement, document.body, lastPressedControl);
    openRef.current = true;
    if (!activeDialog.open) activeDialog.showModal();
    headingRef.current?.focus({ preventScroll: true });
    lockDocumentScroll();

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
      openRef.current = false;
      document.removeEventListener("keydown", trapTab, true);
      unlockDocumentScroll();
      if (activeDialog.open) activeDialog.close();
      // The opener may have left the page while the drawer was open; then focus is simply not moved.
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, [open]);

  function handleCancel(event: SyntheticEvent<HTMLDialogElement>) {
    // Escape: the browser would close the dialog itself; the parent decides instead.
    event.preventDefault();
    onCloseRef.current();
  }

  function handleNativeClose(event: SyntheticEvent<HTMLDialogElement>) {
    // The dialog closed while the parent still has it open: a second Escape that the browser does not let us cancel.
    // The parent decides. If it keeps the drawer open, the dialog is shown again on the next tick, with the same
    // children (the draft stays), the same scroll lock and the same Tab trap, so the drawer never goes invisible.
    const dialog = event.currentTarget;
    if (!openRef.current || dialog.open) return;
    if (onCloseRef.current() !== false) return;
    window.setTimeout(() => {
      if (!openRef.current || dialog.open) return;
      dialog.showModal();
      headingRef.current?.focus({ preventScroll: true });
    }, 0);
  }

  // A click counts as a scrim click only when it lands on the dialog element itself, outside its box. Keyboard
  // clicks report 0,0 on a child, so they never match.
  function isBackdropPoint(event: MouseEvent<HTMLDialogElement> | PointerEvent<HTMLDialogElement>) {
    return event.target === event.currentTarget
      && isPointOutsideRect(event.currentTarget.getBoundingClientRect(), event.clientX, event.clientY);
  }

  function handlePointerDown(event: PointerEvent<HTMLDialogElement>) {
    pressedOnBackdropRef.current = isBackdropPoint(event);
  }

  function handleClick(event: MouseEvent<HTMLDialogElement>) {
    const pressedOnBackdrop = pressedOnBackdropRef.current;
    pressedOnBackdropRef.current = false;
    // The press and the release must both be on the scrim. A drag that starts in a field and ends outside keeps it open.
    if (pressedOnBackdrop && isBackdropPoint(event)) onCloseRef.current();
  }

  return (
    <dialog
      aria-labelledby={titleId}
      aria-modal="true"
      className={size === "form" ? "app-drawer app-drawer-form" : "app-drawer"}
      onCancel={handleCancel}
      onClick={handleClick}
      onClose={handleNativeClose}
      onPointerDown={handlePointerDown}
      ref={dialogRef}
      role="dialog"
    >
      <div className="app-drawer-head">
        <Fragment>{leading}</Fragment>
        <div className="app-drawer-title">
          <h2 id={titleId} ref={headingRef} tabIndex={-1}>{title}</h2>
          {subtitle ? <p className="app-drawer-sub">{subtitle}</p> : null}
        </div>
        <button aria-label="Close" className="app-drawer-close" onClick={() => onCloseRef.current()} type="button">
          <svg aria-hidden="true" fill="none" focusable="false" height="20" stroke="currentColor" strokeLinecap="round" strokeWidth="1.8" viewBox="0 0 24 24" width="20"><path d="M6 6l12 12M18 6 6 18" /></svg>
        </button>
      </div>
      <div className="app-drawer-body">{open ? children : null}</div>
    </dialog>
  );
}
