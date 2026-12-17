"use client";

import { useState, type CSSProperties, type ReactNode } from "react";

type AppShellFrameProps = {
  prelude: ReactNode;
  sidebar: ReactNode;
  header: ReactNode;
  mobileNav: ReactNode;
  children: ReactNode;
};

export function AppShellFrame({ prelude, sidebar, header, mobileNav, children }: AppShellFrameProps) {
  const [expanded, setExpanded] = useState(false);

  return (
    <div
      className="app-layout min-h-screen bg-canvas text-ink"
      data-sidebar-expanded={expanded ? "true" : "false"}
      style={{
        "--sidebar-width": expanded ? "var(--shell-rail-expanded)" : "var(--shell-rail-compact)",
      } as CSSProperties}
    >
      {prelude}
      <aside aria-label="Workspace navigation" className="app-sidebar" id="app-sidebar">
        {sidebar}
        <div className="app-sidebar-footer">
          <button
            aria-controls="app-sidebar"
            aria-expanded={expanded}
            aria-label={expanded ? "Collapse navigation" : "Expand navigation"}
            className="app-sidebar-toggle"
            data-tooltip={expanded ? "Collapse navigation" : "Expand navigation"}
            onClick={() => setExpanded((current) => !current)}
            type="button"
          >
            <span aria-hidden="true" className="app-sidebar-toggle-icon">{expanded ? "‹" : "›"}</span>
            <span className="app-sidebar-toggle-label">{expanded ? "Collapse navigation" : "Expand navigation"}</span>
            <span aria-hidden="true" className="app-sidebar-tooltip">{expanded ? "Collapse navigation" : "Expand navigation"}</span>
          </button>
        </div>
      </aside>
      <div className="app-main">
        {header}
        {children}
      </div>
      {mobileNav}
    </div>
  );
}
