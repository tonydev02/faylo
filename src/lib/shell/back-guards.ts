// Browser Back and Forward with an unsaved draft (#228, #219). Pure, so it is unit tested; back-guard.tsx gives it the browser.

// Asks the owner when its page has a draft. True: the owner stays, so the move is undone.
export type BackGuard = () => boolean;

export type HistoryHost = {
  // The key of the history entry shown now, or null when the browser has no Navigation API.
  currentKey(): string | null;
  // Goes to one entry by its key, however many steps away. Rejects when the move did not happen.
  returnTo(key: string): Promise<unknown>;
  // Without the API: undoes one step Back.
  forward(): void;
};

export function createBackGuards(host: HistoryHost) {
  const guards = new Set<BackGuard>();
  let cameFrom: string | null = null;
  // Set while a declined move is being undone. key null: no Navigation API.
  let restoring: { key: string | null } | null = null;

  function restore(key: string | null) {
    const mark = { key };
    restoring = mark;
    if (key === null) {
      host.forward();
      return;
    }
    host.returnTo(key).catch((error: unknown) => {
      // The entry no longer exists, so there is nothing to return to. Any other failure is a newer move, handled by its own event.
      if (restoring === mark && error instanceof Error && error.name === "InvalidStateError") restoring = null;
    });
  }

  return {
    add(guard: BackGuard): () => void {
      guards.add(guard);
      return () => {
        guards.delete(guard);
      };
    },
    // The browser's current entry changed; fromKey is the entry it left.
    entryChanged(fromKey: string | null) {
      cameFrom = fromKey;
    },
    popState(event: { stopImmediatePropagation(): void }) {
      const here = host.currentKey();
      if (restoring !== null) {
        if (restoring.key === null || restoring.key === here) {
          // Back at the draft's entry: the router sees this event, as for any move.
          restoring = null;
          return;
        }
        // Another press landed elsewhere before the return finished. The owner already chose to stay.
        event.stopImmediatePropagation();
        restore(restoring.key);
        return;
      }
      for (const guard of Array.from(guards)) {
        if (!guard()) continue;
        event.stopImmediatePropagation();
        if (here === null || cameFrom === null) restore(null);
        else if (cameFrom !== here) restore(cameFrom);
        return;
      }
    },
  };
}
