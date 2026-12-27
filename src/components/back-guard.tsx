"use client";

// Browser Back with an unsaved draft (#228). A guard must run before the app router's own popstate listener: the router
// renders the new URL during the same event, and that clears the draft marks. Listeners on window run in the order they were
// added, and a page inside a loading boundary, or one reached by a link, mounts after the router. So one listener is added
// when this module loads, which the root layout does before the router hydrates (the pattern of SettingsBackGuard, #166).
type BackGuard = (event: PopStateEvent) => void;

const GUARDS_SLOT = "__fayloBackGuards";

// The set lives on window, so a hot reload of this module keeps the listener and the registered guards.
function registeredGuards(): Set<BackGuard> {
  const slot = window as unknown as Record<string, Set<BackGuard> | undefined>;
  const existing = slot[GUARDS_SLOT];
  if (existing) return existing;
  const guards = new Set<BackGuard>();
  slot[GUARDS_SLOT] = guards;
  window.addEventListener("popstate", (event) => {
    for (const guard of Array.from(guards)) {
      guard(event);
      // A guard that stopped the event has already asked (or declined): no other guard asks again for the same Back.
      if (event.cancelBubble) break;
    }
  }, true);
  return guards;
}

if (typeof window !== "undefined") registeredGuards();

// Adds a guard and returns the function that removes it. The guard stops the event itself when the owner stays.
export function registerBackGuard(guard: BackGuard): () => void {
  const guards = registeredGuards();
  guards.add(guard);
  return () => {
    guards.delete(guard);
  };
}

// Mounted once by the root layout. It renders nothing; its job is to load this module before the app router hydrates.
export function BackGuardLoader() {
  return null;
}
