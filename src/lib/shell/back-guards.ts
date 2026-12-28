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
  // Set while a declined move is being undone. key null: no Navigation API. guard: the one whose owner chose to stay.
  let restoring: { key: string | null; guard: BackGuard } | null = null;

  function restore(key: string | null, guard: BackGuard) {
    const mark = { key, guard };
    restoring = mark;
    if (key === null) {
      host.forward();
      return;
    }
    host.returnTo(key).catch((error: unknown) => {
      // AbortError: a newer move interrupted the return, and its own event decides. Anything else: the return will not happen
      // (the entry is gone, for example), so the next move asks again.
      if (restoring === mark && !(error instanceof Error && error.name === "AbortError")) restoring = null;
    });
  }

  return {
    add(guard: BackGuard): () => void {
      guards.add(guard);
      return () => {
        guards.delete(guard);
      };
    },
    // The browser's current entry changed; fromKey is the entry it left. A push is a new move of the owner's: it ends a return.
    entryChanged(fromKey: string | null, navigationType: string | null = null) {
      cameFrom = fromKey;
      if (navigationType === "push") restoring = null;
    },
    // The page came back from the browser's page cache: no return is under way any more.
    reset() {
      restoring = null;
    },
    popState(event: { stopImmediatePropagation(): void }) {
      const here = host.currentKey();
      // Without the API the return cannot be recognised, so only the guard that asked is skipped, once.
      let answered: BackGuard | null = null;
      if (restoring !== null) {
        const { key, guard } = restoring;
        if (key === null) {
          answered = guard;
          restoring = null;
        } else if (key === here) {
          // Back at the draft's entry: the router sees this event, as for any move.
          restoring = null;
          return;
        } else {
          // Another press landed elsewhere before the return finished. The owner already chose to stay.
          event.stopImmediatePropagation();
          restore(key, guard);
          return;
        }
      }
      for (const guard of Array.from(guards)) {
        if (guard === answered || !guard()) continue;
        event.stopImmediatePropagation();
        if (here === null || cameFrom === null) restore(null, guard);
        else if (cameFrom !== here) restore(cameFrom, guard);
        return;
      }
    },
  };
}
