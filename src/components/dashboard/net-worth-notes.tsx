"use client";

import { useEffect, useId, useReducer, useRef, type PointerEvent } from "react";
import { CLOSED_NOTES, reduceNotes } from "@/lib/dashboard/net-worth-notes";

// The ⚠ notes disclosure beside the Estimated net worth title (#106, design-system.md). Mouse hover opens the box;
// a click pins or toggles it; a tap toggles it on phones. Escape moves focus back to the button only when the box was open.
const NET_WORTH_NOTE = "Excludes unpaid card balances.";

export function NetWorthNotes() {
  const [state, dispatch] = useReducer(reduceNotes, CLOSED_NOTES);
  const wrapRef = useRef<HTMLSpanElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const boxId = useId();
  const { open } = state;

  // Listeners exist only while the box is open, so Escape and outside clicks cost nothing otherwise.
  useEffect(() => {
    if (!open) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      dispatch({ type: "escape" });
      buttonRef.current?.focus();
    }
    function onDocumentClick(event: MouseEvent) {
      if (!wrapRef.current?.contains(event.target as Node)) dispatch({ type: "outsideClick" });
    }
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("click", onDocumentClick);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("click", onDocumentClick);
    };
  }, [open]);

  // Touch and pen never open the box on hover: a tap arrives only as a click.
  function onPointerEnter(event: PointerEvent<HTMLSpanElement>) {
    if (event.pointerType === "mouse") dispatch({ type: "pointerEnter" });
  }
  function onPointerLeave(event: PointerEvent<HTMLSpanElement>) {
    if (event.pointerType === "mouse") dispatch({ type: "pointerLeave" });
  }

  return (
    <span className="relative inline-flex" onPointerEnter={onPointerEnter} onPointerLeave={onPointerLeave} ref={wrapRef}>
      <button
        aria-controls={boxId}
        aria-expanded={open}
        aria-label="Net worth notes"
        className="inline-flex size-11 shrink-0 items-center justify-center rounded-[10px] text-amber hover:bg-raised"
        onClick={() => dispatch({ type: "buttonClick" })}
        ref={buttonRef}
        type="button"
      >
        <svg aria-hidden="true" className="size-4" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} viewBox="0 0 24 24">
          <path d="M10.3 4.2L2.6 17.5a1.6 1.6 0 0 0 1.4 2.4h16a1.6 1.6 0 0 0 1.4-2.4L13.7 4.2a2 2 0 0 0-3.4 0z" />
          <path d="M12 9.5v4.5M12 16.8v.2" />
        </svg>
      </button>
      {/* The outer box carries the top padding that bridges the button and the box, so the pointer can move between them. */}
      {/* The title comes first in its row, so the button sits near the card's left edge at every width: the box opens to its right. */}
      <span className="absolute left-0 top-full z-10 block w-[min(17.5rem,calc(100vw-3.5rem))] pt-2" hidden={!open} id={boxId}>
        <span className="block rounded-[10px] border border-border bg-surface px-3.5 py-3 text-[12px] leading-5 text-ink">{NET_WORTH_NOTE}</span>
      </span>
    </span>
  );
}
