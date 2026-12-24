"use client";

import type { ReactNode } from "react";
import { signOut } from "@/lib/auth/actions";
import { discardMessageFor } from "@/lib/forms/draft-rules";
import { dirtyDraftKeys } from "@/lib/forms/draft-snapshot";

// The one place a sign-out asks before discarding drafts (#154). The check runs when the owner submits, so it does not
// depend on the guard listeners having attached. The document-level draft guards skip data-discard-guard forms, so a
// sign-out gets exactly one prompt, and the prompt names the settings draft when there is exactly one.
export function SignOutForm({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <form
      action={signOut}
      className={className}
      data-discard-guard
      onSubmit={(event) => {
        const keys = dirtyDraftKeys(event.currentTarget);
        if (keys.length > 0 && !window.confirm(discardMessageFor(keys))) event.preventDefault();
      }}
    >
      {children}
    </form>
  );
}
