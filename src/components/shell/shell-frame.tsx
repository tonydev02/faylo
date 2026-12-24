"use client";

import { useState, type ReactNode } from "react";
import { Icon } from "@/components/shell/icons";

// Owns the sidebar's expanded state, which decides both the rail width and the content offset.
export function ShellFrame({
  brand,
  navigation,
  header,
  mobileNavigation,
  wide = false,
  children,
}: {
  // A page that fills the width beside the sidebar (Categories, #144) instead of the 1440px column.
  wide?: boolean;
  brand: ReactNode;
  navigation: ReactNode;
  header: ReactNode;
  mobileNavigation: ReactNode;
  children: ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);

  return (
    <div className="min-h-screen bg-canvas text-ink">
      <a className="skip-link" href="#main-content">Skip to main content</a>

      <aside className="app-sidebar fixed inset-y-0 left-0 z-30 hidden flex-col border-r border-border bg-chrome lg:flex" data-expanded={expanded} id="app-sidebar">
        <div className="app-sidebar-brand">{brand}</div>
        {navigation}
        <div className="app-sidebar-footer mt-auto border-t border-border">
          <button
            aria-controls="app-sidebar"
            aria-expanded={expanded}
            className="sidebar-link w-full"
            onClick={() => setExpanded((value) => !value)}
            type="button"
          >
            <Icon className="size-[21px] shrink-0" name="sidebar" />
            <span className="sidebar-label">{expanded ? "Collapse sidebar" : "Expand sidebar"}</span>
          </button>
        </div>
      </aside>

      <div className={`min-w-0 transition-[padding] duration-150 motion-reduce:transition-none ${expanded ? "lg:pl-[204px]" : "lg:pl-[88px]"}`}>
        {header}
        <main id="main-content" tabIndex={-1} className={`mx-auto min-h-[calc(100vh-64px)] lg:min-h-[calc(100vh-68px)] ${wide ? "" : "max-w-[1440px] "}px-4 pb-[calc(6rem+env(safe-area-inset-bottom))] pt-7 sm:px-6 sm:pt-8 lg:px-8 lg:pb-16 lg:pt-10`}>
          {children}
        </main>
      </div>

      {mobileNavigation}
    </div>
  );
}
