"use client";

import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { sidebarCookieString } from "@/components/shell/sidebar-preference";

type SidebarState = { expanded: boolean; toggle: () => void };

const SidebarContext = createContext<SidebarState | null>(null);

// The root layout reads the saved choice and passes it in, so the server render and the first paint match it.
// The provider sits in the root layout, so the choice also survives client-side navigation between pages.
export function SidebarStateProvider({ initialExpanded, children }: { initialExpanded: boolean; children: ReactNode }) {
  const [expanded, setExpanded] = useState(initialExpanded);

  const toggle = useCallback(() => {
    const next = !expanded;
    setExpanded(next);
    document.cookie = sidebarCookieString(next);
  }, [expanded]);

  const value = useMemo(() => ({ expanded, toggle }), [expanded, toggle]);
  return <SidebarContext.Provider value={value}>{children}</SidebarContext.Provider>;
}

export function useSidebarState(): SidebarState {
  const state = useContext(SidebarContext);
  if (!state) throw new Error("useSidebarState must be used inside SidebarStateProvider (the root layout).");
  return state;
}
