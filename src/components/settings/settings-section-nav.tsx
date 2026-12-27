"use client";

import { useEffect, useRef, useState } from "react";

// The jump links to the three sections (#164). The hashes stay as they were, so links from Categories and Transactions
// still land on the payment methods section. The class name is what the draft guard (settings-draft-guard.tsx) uses to
// scroll to a section without a discard prompt, so it must not change.
const LINKS = [
  { id: "general", label: "General" },
  { id: "transactions", label: "Payment methods" },
  { id: "account", label: "Account" },
] as const;

// A section counts as "in view" once its top edge has passed this line below the top of the viewport.
const VIEW_LINE_PX = 120;

// Keys that scroll the page when focus is not in a field. Typing in a field must not release a jump.
const SCROLL_KEYS = new Set(["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "]);

function sectionIdFromHash(hash: string): string | null {
  const id = hash.replace(/^#/, "");
  return LINKS.some((link) => link.id === id) ? id : null;
}

export function SettingsSectionNav() {
  const [active, setActive] = useState<string>(LINKS[0].id);
  const navRef = useRef<HTMLElement>(null);
  // A jump (a link click, or a hash in the URL) holds its section until the owner scrolls with their own input.
  const pinnedRef = useRef<string | null>(null);

  useEffect(() => {
    let frame = 0;
    pinnedRef.current = sectionIdFromHash(window.location.hash);

    function update() {
      frame = 0;
      if (pinnedRef.current) {
        setActive(pinnedRef.current);
        return;
      }
      // In the dialog the sections scroll inside .settings-dialog-content, so the view line and the end of the view are
      // that box's, not the window's (#166). On the page there is no such box and the window is the view.
      const scroller = navRef.current?.closest<HTMLElement>(".settings-dialog-content") ?? null;
      const viewTop = scroller ? scroller.getBoundingClientRect().top : 0;
      const atBottom = scroller
        ? scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 2
        : window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2;
      let current: string = LINKS[0].id;
      for (const link of LINKS) {
        const section = document.getElementById(link.id);
        if (section && section.getBoundingClientRect().top <= viewTop + VIEW_LINE_PX) current = link.id;
      }
      setActive(atBottom ? LINKS[LINKS.length - 1].id : current);
    }
    function schedule() {
      if (!frame) frame = window.requestAnimationFrame(update);
    }
    function release() {
      if (pinnedRef.current === null) return;
      pinnedRef.current = null;
      schedule();
    }
    function handleKeyDown(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      const editing = target?.closest("input, textarea, select, [contenteditable='true']");
      if (!editing && SCROLL_KEYS.has(event.key)) release();
    }
    // Runs in the capture phase on window, before the draft guard: the guard stops a jump click from reaching the page
    // and changes the hash with replaceState (no hashchange event), so this listener is the only place that sees the jump.
    function handleClick(event: MouseEvent) {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const target = event.target;
      const anchor = target instanceof Element ? target.closest<HTMLAnchorElement>(".settings-section-nav a[href^='#']") : null;
      const id = anchor ? sectionIdFromHash(anchor.hash) : null;
      if (!id) return;
      pinnedRef.current = id;
      setActive(id);
    }
    function handleHashChange() {
      pinnedRef.current = sectionIdFromHash(window.location.hash);
      schedule();
    }

    update();
    // Capture scroll events from any scrolling element, so the spy also follows a scrolled dialog body.
    document.addEventListener("scroll", schedule, { capture: true, passive: true });
    window.addEventListener("wheel", release, { passive: true });
    window.addEventListener("touchmove", release, { passive: true });
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("resize", schedule);
    window.addEventListener("hashchange", handleHashChange);
    window.addEventListener("click", handleClick, true);
    return () => {
      window.removeEventListener("click", handleClick, true);
      document.removeEventListener("scroll", schedule, { capture: true });
      window.removeEventListener("wheel", release);
      window.removeEventListener("touchmove", release);
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("hashchange", handleHashChange);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <nav aria-label="Settings sections" className="settings-section-nav" ref={navRef}>
      {LINKS.map((link) => (
        <a aria-current={active === link.id ? "location" : undefined} href={`#${link.id}`} key={link.id}>{link.label}</a>
      ))}
    </nav>
  );
}
