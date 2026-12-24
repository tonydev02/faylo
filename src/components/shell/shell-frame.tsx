"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Icon } from "@/components/shell/icons";
import { useSidebarState } from "@/components/shell/sidebar-state";

// Lays out the sidebar and the page. The expanded choice comes from SidebarStateProvider (remembered in a cookie).
export function ShellFrame({
  brand,
  navigation,
  header,
  mobileNavigation,
  wide = false,
  loading = false,
  children,
}: {
  // A page that fills the width beside the sidebar (Categories, #144) instead of the 1440px column.
  wide?: boolean;
  // While React streams a route, the fallback and the hidden page are both in the document, so the fallback's shell
  // carries no ids and no skip link (#162).
  loading?: boolean;
  brand: ReactNode;
  navigation: ReactNode;
  header: ReactNode;
  mobileNavigation: ReactNode;
  children: ReactNode;
}) {
  const { expanded, toggle } = useSidebarState();
  // Escape hides the collapsed rail's tooltips until the pointer moves over the rail or focus moves into it (#162).
  const [tipsHidden, setTipsHidden] = useState(false);

  useEffect(() => {
    function hideTips(event: KeyboardEvent) {
      if (event.key === "Escape") setTipsHidden(true);
    }
    document.addEventListener("keydown", hideTips);
    return () => document.removeEventListener("keydown", hideTips);
  }, []);

  function showTips() {
    setTipsHidden(false);
  }

  return (
    <div className="min-h-screen bg-canvas text-ink">
      {loading ? null : <a className="skip-link" href="#main-content">Skip to main content</a>}

      <aside
        className="app-sidebar fixed inset-y-0 left-0 z-30 hidden flex-col border-r border-border bg-chrome lg:flex"
        data-expanded={expanded}
        data-tips-hidden={tipsHidden}
        id={loading ? undefined : "app-sidebar"}
        onFocus={showTips}
        onPointerOver={showTips}
      >
        <div className="app-sidebar-brand">{brand}</div>
        {navigation}
        <div className="app-sidebar-footer mt-auto border-t border-border">
          <button
            aria-controls={loading ? undefined : "app-sidebar"}
            aria-expanded={expanded}
            aria-label={expanded ? "Collapse sidebar" : "Expand sidebar"}
            className="sidebar-toggle"
            onClick={toggle}
            type="button"
          >
            <Icon className="sidebar-toggle-panel size-[21px] shrink-0" name="sidebar" />
            <span className="sidebar-label">Collapse</span>
            <Icon className="sidebar-toggle-chevron size-4 shrink-0" name="chevrons" />
            <span aria-hidden="true" className="sidebar-tip">{expanded ? "Collapse sidebar" : "Expand sidebar"}</span>
          </button>
        </div>
      </aside>

      <div className={`min-w-0 transition-[padding] duration-150 motion-reduce:transition-none ${expanded ? "lg:pl-[204px]" : "lg:pl-[72px]"}`}>
        {header}
        <main id={loading ? undefined : "main-content"} tabIndex={-1} className={`mx-auto min-h-[calc(100vh-64px)] lg:min-h-[calc(100vh-68px)] ${wide ? "" : "max-w-[1440px] "}px-4 pb-[calc(6rem+env(safe-area-inset-bottom))] pt-7 sm:px-6 sm:pt-8 lg:px-8 lg:pb-16 lg:pt-10`}>
          {children}
        </main>
      </div>

      {mobileNavigation}
    </div>
  );
}
