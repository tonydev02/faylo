"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { signOut } from "@/lib/auth/actions";
import { shouldCloseAccountMenuOnFocusOut } from "@/lib/shell/account-menu-focus";
import { Icon } from "@/components/shell/icons";

// Avatar menu with Settings and Sign out. A disclosure: Escape and an outside click close it.
export function AccountMenu() {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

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
        aria-expanded={open}
        aria-label="Account menu"
        className="inline-flex size-10 items-center justify-center rounded-full border border-mint/25 bg-forest/60 text-mint transition-colors hover:bg-forest"
        onClick={() => setOpen((value) => !value)}
        ref={buttonRef}
        type="button"
      >
        <Icon className="size-[18px]" name="user" />
      </button>
      {open && (
        <div className="absolute right-0 top-full z-40 mt-2 w-52 rounded-xl border border-border bg-surface p-1.5 shadow-[0_12px_32px_rgb(0_0_0/0.45)]" id="account-menu">
          <Link
            className="flex min-h-11 items-center gap-3 rounded-lg px-3 text-[14px] text-ink transition-colors hover:bg-raised"
            data-confirm-discard="true"
            href="/settings"
            onClick={() => setOpen(false)}
          >
            <Icon className="size-[18px] shrink-0 text-muted" name="settings" />
            Settings
          </Link>
          <form action={signOut} data-discard-guard data-draft-guard="true">
            <button className="flex min-h-11 w-full items-center gap-3 rounded-lg px-3 text-left text-[14px] text-ink transition-colors hover:bg-raised" type="submit">
              <Icon className="size-[18px] shrink-0 text-muted" name="arrow" />
              Sign out
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
