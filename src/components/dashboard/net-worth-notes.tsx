"use client";

import { useEffect, useId, useReducer, useRef, type PointerEvent } from "react";
import { CLOSED_NOTES, reduceNotes } from "@/lib/dashboard/net-worth-notes";
import { netWorthNoteKey, type TrackedAssetNote } from "@/lib/tracked-assets/conversion";

// The ⚠ notes disclosure beside the Estimated net worth title (#106, design-system.md). Mouse hover opens the box;
// a click pins or toggles it; a tap toggles it on phones. Escape moves focus back to the button only when the box was open.
// The box is positioned against the card's header row (the row must be `relative`), right-aligned under it, so it stays
// inside the card at every width and never covers the total on desktop. Leaving the button or the box starts a short
// grace period, so the pointer can cross the gap onto the box without closing it.
const NET_WORTH_NOTE = "Excludes unpaid card balances.";
const HOVER_GRACE_MS = 150;

// #135: keyboard focus on the button opens the box, and leaving the button closes it unless it is pinned or hovered.
// The Accounts list places the box under the "Estimated net worth" label, left-aligned, with its title as the mockup
// draws it (variant "accounts"); the Dashboard keeps its right-aligned box (variant "dashboard").
// `notes` are the per-account lines after the caveat: stale values and investment accounts with no value yet (#108).
export function NetWorthNotes({ notes, variant = "dashboard" }: { notes: readonly TrackedAssetNote[]; variant?: "dashboard" | "accounts" }) {
  const [state, dispatch] = useReducer(reduceNotes, CLOSED_NOTES);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const graceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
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
      const target = event.target as Node;
      if (buttonRef.current?.contains(target) || boxRef.current?.contains(target)) return;
      dispatch({ type: "outsideClick" });
    }
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("click", onDocumentClick);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("click", onDocumentClick);
    };
  }, [open]);

  useEffect(() => () => {
    if (graceTimer.current !== null) clearTimeout(graceTimer.current);
  }, []);

  // Touch and pen never open the box on hover: a tap arrives only as a click.
  function onPointerEnter(event: PointerEvent<HTMLElement>) {
    if (event.pointerType !== "mouse") return;
    if (graceTimer.current !== null) clearTimeout(graceTimer.current);
    graceTimer.current = null;
    dispatch({ type: "pointerEnter" });
  }
  function onPointerLeave(event: PointerEvent<HTMLElement>) {
    if (event.pointerType !== "mouse") return;
    dispatch({ type: "pointerLeave" });
    graceTimer.current = setTimeout(() => {
      graceTimer.current = null;
      dispatch({ type: "hoverEnd" });
    }, HOVER_GRACE_MS);
  }

  return (
    <>
      <button
        aria-controls={boxId}
        aria-expanded={open}
        aria-label="Net worth notes"
        className="inline-flex size-11 shrink-0 items-center justify-center rounded-[10px] text-amber hover:bg-raised"
        onBlur={() => dispatch({ type: "blur" })}
        onClick={() => dispatch({ type: "buttonClick" })}
        onFocus={() => dispatch({ type: "focus" })}
        onPointerEnter={onPointerEnter}
        onPointerLeave={onPointerLeave}
        ref={buttonRef}
        type="button"
      >
        <svg aria-hidden="true" className="size-4" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} viewBox="0 0 24 24">
          <path d="M10.3 4.2L2.6 17.5a1.6 1.6 0 0 0 1.4 2.4h16a1.6 1.6 0 0 0 1.4-2.4L13.7 4.2a2 2 0 0 0-3.4 0z" />
          <path d="M12 9.5v4.5M12 16.8v.2" />
        </svg>
      </button>
      {variant === "accounts" ? (
        <div
          className="absolute left-0 top-full z-10 mt-1.5 box-border w-[min(340px,100%)] rounded-[10px] border border-border bg-raised px-4 py-3.5 text-[13px] leading-5 text-ink"
          hidden={!open}
          id={boxId}
          onPointerEnter={onPointerEnter}
          onPointerLeave={onPointerLeave}
          ref={boxRef}
        >
          <p className="font-semibold">Net worth notes</p>
          <p className="mt-1">{NET_WORTH_NOTE}</p>
          {notes.length > 0 && (
            <ul className="mt-2 list-disc space-y-1 pl-4.5 text-muted">
              {notes.map((note) => <li key={netWorthNoteKey(note)}>{note.text}</li>)}
            </ul>
          )}
        </div>
      ) : (
        <div
          className="absolute right-0 top-full z-10 mt-2 w-[min(17.5rem,100%)] rounded-[10px] border border-border bg-surface px-3.5 py-3 text-[12px] leading-5 text-ink"
          hidden={!open}
          id={boxId}
          onPointerEnter={onPointerEnter}
          onPointerLeave={onPointerLeave}
          ref={boxRef}
        >
          <ul className="grid gap-1.5">
            <li>{NET_WORTH_NOTE}</li>
            {notes.map((note) => <li key={netWorthNoteKey(note)}>{note.text}</li>)}
          </ul>
        </div>
      )}
    </>
  );
}
