"use client";

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { isSearchShortcut } from "@/lib/shell/search-shortcut";
import { Icon } from "@/components/shell/icons";
import { SEARCH_FIELD_RADIUS_CLASS } from "@/components/shell/top-bar-classes";

// Header search. Submits a plain GET form to /transactions?q=, so it works without JavaScript.
// Below sm the field collapses to an icon that opens the same form as a row under the header.
const noopSubscribe = () => () => {};

function readIsMac() {
  return /Mac|iPhone|iPad/.test(navigator.platform);
}

function readShortcutLabel() {
  return readIsMac() ? "⌘ K" : "Ctrl K";
}

// Opened by the browser itself, before React had attached its handlers (#215).
function isNativelyOpen(form: HTMLFormElement | null): form is HTMLFormElement {
  return form !== null && typeof form.hidePopover === "function" && form.matches(":popover-open");
}

// The applied search text and the other filters a search keeps (#131). Typing does not apply the text: Enter does, and the
// Enter hint shows while the field differs from what the list is showing.
export function SearchForm({ applied = "", hiddenFields = {} }: { applied?: string; hiddenFields?: Record<string, string> }) {
  const [open, setOpen] = useState(false);
  const [focusRequest, setFocusRequest] = useState(0);
  const [draft, setDraft] = useState(applied);
  const dirty = draft.trim() !== applied.trim();
  const shortcutLabel = useSyncExternalStore(noopSubscribe, readShortcutLabel, () => "Ctrl K");
  // False in the server's HTML and on the first client render. Until then the browser runs the button and reports its state (#215).
  const interactive = useSyncExternalStore(noopSubscribe, () => true, () => false);
  const inputRef = useRef<HTMLInputElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const dialogOpen = document.querySelector("dialog[open]") !== null;
      if (!isSearchShortcut(event, { isMac: readIsMac(), dialogOpen })) return;
      event.preventDefault();
      setOpen(true);
      setFocusRequest((count) => count + 1);
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    if (focusRequest > 0) inputRef.current?.focus();
  }, [focusRequest]);

  // What the owner did before hydration is taken over: a form the browser opened, and text typed into it (#215).
  useEffect(() => {
    const input = inputRef.current;
    if (!input || (!isNativelyOpen(formRef.current) && input.value === input.defaultValue)) return;
    const frame = window.requestAnimationFrame(() => {
      setDraft(input.value);
      if (!isNativelyOpen(formRef.current)) return;
      setOpen(true);
      setFocusRequest((count) => count + 1);
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);

  // Once the form is shown by its own class, it leaves the browser's top layer in the same paint, so nothing moves.
  useLayoutEffect(() => {
    if (open && isNativelyOpen(formRef.current)) formRef.current.hidePopover();
  }, [open]);

  function openSearch() {
    setOpen(true);
    setFocusRequest((count) => count + 1);
  }

  return (
    <div className="flex items-center lg:mr-auto">
      <button
        aria-controls="header-search"
        aria-expanded={interactive ? open : undefined}
        aria-label="Search transactions"
        ref={toggleRef}
        className={`inline-flex size-11 items-center justify-center ${SEARCH_FIELD_RADIUS_CLASS} border border-border text-muted transition-colors hover:bg-raised hover:text-ink sm:hidden`}
        onClick={(event) => {
          // React handles the tap; without this the browser would also open the form as a popover.
          event.preventDefault();
          if (open) setOpen(false);
          else openSearch();
        }}
        popoverTarget={interactive ? undefined : "header-search"}
        type="button"
      >
        <Icon className="size-[18px]" name="search" />
      </button>
      <form
        action="/transactions"
        aria-label="Search transactions"
        className={`${open ? "flex" : "hidden"} absolute inset-x-0 top-full z-30 bottom-auto h-auto w-auto overflow-visible text-ink border-b border-border bg-chrome p-3 sm:static sm:flex sm:w-[min(30vw,348px)] sm:border-0 sm:bg-transparent sm:p-0`}
        id="header-search"
        method="get"
        onSubmit={() => setOpen(false)}
        popover="manual"
        ref={formRef}
        role="search"
      >
        <div className={`flex min-h-11 min-w-0 flex-1 items-center gap-2.5 ${SEARCH_FIELD_RADIUS_CLASS} border border-border bg-surface px-3 transition-colors focus-within:border-mint/60`}>
          <Icon className="size-[18px] shrink-0 text-muted" name="search" />
          <label className="sr-only" htmlFor="header-search-input">Search transactions</label>
          <input
            aria-keyshortcuts="Control+K Meta+K"
            autoComplete="off"
            className="min-w-0 flex-1 bg-transparent text-[14px] text-ink placeholder:text-muted focus:outline-none"
            id="header-search-input"
            maxLength={120}
            name="q"
            onKeyDown={(event) => {
              if (event.key !== "Escape") return;
              setOpen(false);
              toggleRef.current?.focus();
            }}
            onChange={(event) => setDraft(event.target.value)}
            placeholder="Search transactions"
            ref={inputRef}
            type="search"
            defaultValue={applied}
          />
          {dirty && <span aria-hidden="true" className="shrink-0 rounded border border-mint px-1.5 py-0.5 text-[11px] text-mint">Enter</span>}
          {!dirty && <kbd aria-hidden="true" className="hidden shrink-0 rounded border border-border bg-raised px-1.5 py-0.5 text-[12px] text-muted lg:inline-block">{shortcutLabel}</kbd>}
          {Object.entries(hiddenFields).map(([name, value]) => <input key={name} name={name} type="hidden" value={value} />)}
        </div>
      </form>
    </div>
  );
}
