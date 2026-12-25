"use client";

import { useEffect, useState } from "react";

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

export function SettingsSectionNav() {
  const [active, setActive] = useState<string>(LINKS[0].id);

  useEffect(() => {
    let frame = 0;
    function update() {
      frame = 0;
      const atBottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2;
      let current: string = LINKS[0].id;
      for (const link of LINKS) {
        const section = document.getElementById(link.id);
        if (section && section.getBoundingClientRect().top <= VIEW_LINE_PX) current = link.id;
      }
      setActive(atBottom ? LINKS[LINKS.length - 1].id : current);
    }
    function schedule() {
      if (!frame) frame = window.requestAnimationFrame(update);
    }
    update();
    // Capture scroll events from any scrolling element, so the spy also follows a scrolled dialog body.
    document.addEventListener("scroll", schedule, { capture: true, passive: true });
    window.addEventListener("resize", schedule);
    window.addEventListener("hashchange", schedule);
    return () => {
      document.removeEventListener("scroll", schedule, { capture: true });
      window.removeEventListener("resize", schedule);
      window.removeEventListener("hashchange", schedule);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, []);

  return (
    <nav aria-label="Settings sections" className="settings-section-nav">
      {LINKS.map((link) => (
        <a aria-current={active === link.id ? "location" : undefined} href={`#${link.id}`} key={link.id}>{link.label}</a>
      ))}
    </nav>
  );
}
