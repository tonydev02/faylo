"use client";

import { useSyncExternalStore, type ReactNode } from "react";

// Shared Dashboard amount visibility (R1.2, #68). Every Dashboard amount should render through <Amount>,
// so hidden values are removed from the accessible text as well as the screen.
// The choice is remembered per device in localStorage and shared across cards and open tabs.
//
// Adopting it (no client boundary needed in the caller):
//   import { Amount } from "@/components/dashboard/amount-visibility";
//   <Amount>{formatMoney(value, "JPY")}</Amount>
// This module is a client component, so a server component (for example a card rendered from page.tsx)
// can import and render <Amount> directly. Pass only a pre-formatted string as children; do not pass
// other React nodes, because a hidden amount replaces the whole child with "••••".
// Use the AmountVisibilityRoot wrapper once per page (DashboardView already has it).

const STORAGE_KEY = "faylo.dashboard.hideAmounts";
const listeners = new Set<() => void>();

function readHidden(): boolean {
  try {
    return window.localStorage.getItem(STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange);
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === STORAGE_KEY) onChange();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener("storage", onStorage);
  };
}

export function toggleAmountsHidden(): void {
  const next = !readHidden();
  try {
    window.localStorage.setItem(STORAGE_KEY, next ? "1" : "0");
  } catch {
    // Storage can be unavailable (private mode); the toggle still works for this page view.
  }
  listeners.forEach((listener) => listener());
}

// Fallback value of false for server rendering; the stored preference applies after hydration.
export function useAmountsHidden(): boolean {
  return useSyncExternalStore(subscribe, readHidden, () => false);
}

// Root wrapper exposing the state as data-amounts-hidden for CSS hooks. display: contents keeps the layout unchanged.
export function AmountVisibilityRoot({ children }: { children: ReactNode }) {
  const hidden = useAmountsHidden();
  return <div className="contents" data-amounts-hidden={hidden ? "true" : "false"}>{children}</div>;
}

export function Amount({ children, className }: { children: string; className?: string }) {
  const hidden = useAmountsHidden();
  if (!hidden) return <span className={className}>{children}</span>;
  return (
    <span className={className}>
      <span aria-hidden="true">••••</span>
      <span className="sr-only">Amount hidden</span>
    </span>
  );
}

const EYE_PATH = "M2 12Q12 -3 22 12Q12 27 2 12ZM15 12A3 3 0 1 1 9 12A3 3 0 1 1 15 12";
const CLOSED_EYE_PATH = "M3 3L21 21M9 5.4Q15 3 22 12L19 15.6M6 7Q4 8 2 12Q9 22 17 18M10 10Q8 14 14 14";

// The label states the action: "Hide amounts" while amounts show, "Show amounts" while hidden.
export function AmountVisibilityToggle() {
  const hidden = useAmountsHidden();
  const label = hidden ? "Show amounts" : "Hide amounts";
  return (
    <button
      aria-label={label}
      className="inline-flex size-11 shrink-0 items-center justify-center rounded-[10px] text-muted hover:text-ink"
      onClick={toggleAmountsHidden}
      title={label}
      type="button"
    >
      <svg aria-hidden="true" className="size-[18px]" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} viewBox="0 0 24 24">
        <path d={hidden ? CLOSED_EYE_PATH : EYE_PATH} />
      </svg>
    </button>
  );
}
