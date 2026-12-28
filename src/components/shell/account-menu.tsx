"use client";

import Link from "next/link";
import { useEffect, useRef, useState, useSyncExternalStore, type MouseEvent } from "react";
import { shouldCloseAccountMenuOnFocusOut } from "@/lib/shell/account-menu-focus";
import { isNativelyOpen } from "@/lib/shell/native-popover";
import { Icon } from "@/components/shell/icons";
import { AVATAR_BUTTON_CLASS } from "@/components/shell/top-bar-classes";
import { SignOutForm } from "@/components/shell/sign-out-form";

const noopSubscribe = () => () => {};

// Avatar menu with Settings and Sign out. A disclosure: Escape and an outside click close it.
// Until the page is interactive the browser runs it as a native popover, which also works without scripts (#241). Then this
// component takes over, and the menu is in the document only while it is open.
export function AccountMenu() {
  // False in the server's HTML and while React hydrates it. True at once on a page reached by a link inside the app.
  const hydrated = useSyncExternalStore(noopSubscribe, () => true, () => false);
  const [interactive, setInteractive] = useState(hydrated);
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  // A menu the browser opened stays open. Both states change in one render, so the menu never leaves the screen.
  useEffect(() => {
    if (interactive) return;
    const frame = window.requestAnimationFrame(() => {
      if (isNativelyOpen(menuRef.current)) setOpen(true);
      setInteractive(true);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [interactive]);

  useEffect(() => {
    if (!open) return;

    function onPointerDown(event: PointerEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      setOpen(false);
      buttonRef.current?.focus();
    }

    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  function toggle(event: MouseEvent<HTMLButtonElement>) {
    // React handles the press; without this the browser would also toggle the menu.
    event.preventDefault();
    setOpen(!(open || isNativelyOpen(menuRef.current)));
    setInteractive(true);
  }

  return (
    <div
      className="relative"
      onBlur={(event) => {
        const root = rootRef.current;
        if (root && shouldCloseAccountMenuOnFocusOut(event.relatedTarget, (node) => root.contains(node))) setOpen(false);
      }}
      ref={rootRef}
    >
      <button
        aria-controls="account-menu"
        aria-expanded={interactive ? open : undefined}
        aria-label="Account menu"
        className={AVATAR_BUTTON_CLASS}
        onClick={toggle}
        popoverTarget={interactive ? undefined : "account-menu"}
        ref={buttonRef}
        type="button"
      >
        <Icon className="size-[18px]" name="user" />
      </button>
      {(open || !interactive) && (
        <div
          className={`${interactive ? "" : "hidden "}absolute right-0 top-full z-40 mt-2 w-52 rounded-xl border border-border bg-surface p-1.5 shadow-[0_12px_32px_rgb(0_0_0/0.45)]`}
          id="account-menu"
          popover={interactive ? undefined : "auto"}
          ref={menuRef}
        >
          <Link
            className="flex min-h-11 items-center gap-3 rounded-lg px-3 text-[14px] text-ink transition-colors hover:bg-raised"
            data-confirm-discard="true"
            href="/settings"
            onClick={() => setOpen(false)}
          >
            <Icon className="size-[18px] shrink-0 text-muted" name="settings" />
            Settings
          </Link>
          <SignOutForm>
            <button className="flex min-h-11 w-full items-center gap-3 rounded-lg px-3 text-left text-[14px] text-ink transition-colors hover:bg-raised" type="submit">
              <Icon className="size-[18px] shrink-0 text-muted" name="arrow" />
              Sign out
            </button>
          </SignOutForm>
        </div>
      )}
    </div>
  );
}
