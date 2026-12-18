"use client";

import { createContext, useContext, useSyncExternalStore, type ReactNode } from "react";
import { AMOUNT_VISIBILITY_COOKIE, amountVisibilityCookie, amountsHiddenFromCookie } from "@/lib/dashboard/amount-visibility-cookie";

// Shared Dashboard amount visibility (R1.2, #68). The preference is a per-device cookie that the server reads, so the
// first paint already hides amounts: no flash of real values. This is a privacy screen against shoulder-surfing, not
// confidentiality; values may still be present in the RSC page data. Every Dashboard amount should render through
// <Amount>, which hides values from the visible text and from assistive technology.
//
// Adopting it (no client boundary needed in the caller):
//   import { Amount } from "@/components/dashboard/amount-visibility";
//   <Amount>{formatMoney(value, "JPY")}</Amount>
// This module is a client component, so a server component can import and render <Amount> directly. Pass only a
// pre-formatted string as children; the child is replaced by "••••" while hidden. Wrap the page once in
// AmountVisibilityRoot with the server-read preference (DashboardView already does).

// The server-read value, provided by AmountVisibilityRoot. It is the first render's state on both server and client.
const InitialHiddenContext = createContext(false);
const listeners = new Set<() => void>();

function cookieHidden(): boolean {
  const entry = document.cookie.split(";").map((part) => part.trim()).find((part) => part.startsWith(`${AMOUNT_VISIBILITY_COOKIE}=`));
  return amountsHiddenFromCookie(entry?.slice(AMOUNT_VISIBILITY_COOKIE.length + 1));
}

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange);
  return () => {
    listeners.delete(onChange);
  };
}

function setAmountsHidden(hidden: boolean): void {
  document.cookie = amountVisibilityCookie(hidden, window.location.protocol === "https:");
  listeners.forEach((listener) => listener());
}

export function useAmountsHidden(): boolean {
  const initialHidden = useContext(InitialHiddenContext);
  return useSyncExternalStore(subscribe, cookieHidden, () => initialHidden);
}

// Root wrapper exposing the state as data-amounts-hidden for CSS hooks. display: contents keeps the layout unchanged.
export function AmountVisibilityRoot({ initialHidden, children }: { initialHidden: boolean; children: ReactNode }) {
  return (
    <InitialHiddenContext.Provider value={initialHidden}>
      <AmountVisibilityFrame>{children}</AmountVisibilityFrame>
    </InitialHiddenContext.Provider>
  );
}

function AmountVisibilityFrame({ children }: { children: ReactNode }) {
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
      onClick={() => setAmountsHidden(!hidden)}
      title={label}
      type="button"
    >
      <svg aria-hidden="true" className="size-[18px]" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} viewBox="0 0 24 24">
        <path d={hidden ? CLOSED_EYE_PATH : EYE_PATH} />
      </svg>
    </button>
  );
}
