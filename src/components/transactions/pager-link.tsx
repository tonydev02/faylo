"use client";

import Link from "next/link";
import { useLinkStatus } from "next/link";
import { createContext, useContext, useEffect, type ReactNode } from "react";

// The list card hears that a pager link is navigating, so it can set aria-busy until the next page arrives (#161).
export const PagerPendingContext = createContext<((pending: boolean) => void) | null>(null);

// A fixed-size mark inside the link: it only changes opacity, so the pending state never shifts the layout.
function PendingMark() {
  const { pending } = useLinkStatus();
  const report = useContext(PagerPendingContext);
  useEffect(() => {
    report?.(pending);
    return () => report?.(false);
  }, [pending, report]);
  return <span aria-hidden="true" className={pending ? "tx-pager-busy is-pending" : "tx-pager-busy"} />;
}

export function PagerLink({ className, href, rel, children }: { className: string; href: string; rel?: "prev" | "next"; children: ReactNode }) {
  return (
    <Link className={className} data-confirm-discard="true" href={href} rel={rel} scroll={false}>
      {children}
      <PendingMark />
    </Link>
  );
}
