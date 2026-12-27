"use client";

import { createBackGuards, type BackGuard } from "@/lib/shell/back-guards";

// Browser Back or Forward with an unsaved draft (#228, #219). A guard must run before the app router's own popstate listener: the
// router renders the new URL during the same event, and that clears the draft marks. Listeners on window run in the order they were
// added, and a page inside a loading boundary, or one reached by a link, mounts after the router. So one listener is added
// when this module loads, which the root layout does before the router hydrates.
type BackGuards = ReturnType<typeof createBackGuards>;

// The part of the Navigation API used here. TypeScript's DOM types do not have it yet.
type NavigationEntry = { key: string };
type NavigationApi = EventTarget & {
  currentEntry: NavigationEntry | null;
  traverseTo(key: string): { committed: Promise<unknown>; finished: Promise<unknown> };
};

const GUARDS_SLOT = "__fayloBackGuardRegistry";

function navigationApi(): NavigationApi | null {
  return (window as unknown as { navigation?: NavigationApi }).navigation ?? null;
}

// The registry lives on window, so a hot reload of this module keeps the listeners and the registered guards.
function registry(): BackGuards {
  const slot = window as unknown as Record<string, BackGuards | undefined>;
  const existing = slot[GUARDS_SLOT];
  if (existing) return existing;
  const guards = createBackGuards({
    currentKey: () => navigationApi()?.currentEntry?.key ?? null,
    returnTo: (key) => {
      const navigation = navigationApi();
      if (!navigation) return Promise.resolve();
      const { committed, finished } = navigation.traverseTo(key);
      // Both promises reject together; an unhandled one would be reported as a page error.
      finished.catch(() => {});
      return committed;
    },
    forward: () => window.history.forward(),
  });
  slot[GUARDS_SLOT] = guards;
  navigationApi()?.addEventListener("currententrychange", (event) => {
    const change = event as Event & { from?: NavigationEntry | null; navigationType?: string | null };
    guards.entryChanged(change.from?.key ?? null, change.navigationType ?? null);
  });
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) guards.reset();
  });
  window.addEventListener("popstate", (event) => guards.popState(event), true);
  return guards;
}

if (typeof window !== "undefined") registry();

// Adds a guard and returns the function that removes it. The guard asks the owner and returns true when the owner stays.
export function registerBackGuard(guard: BackGuard): () => void {
  return registry().add(guard);
}

// Mounted once by the root layout. It renders nothing; its job is to load this module before the app router hydrates.
export function BackGuardLoader() {
  return null;
}
