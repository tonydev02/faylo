"use client";

import { useEffect } from "react";

let settingsOpener: HTMLElement | null = null;

export function getSettingsOpener(): HTMLElement | null {
  return settingsOpener;
}

export function SettingsOpenerTracker() {
  useEffect(() => {
    function rememberSettingsOpener(event: globalThis.MouseEvent) {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const link = target.closest<HTMLAnchorElement>("a[href]");
      if (link?.getAttribute("href") === "/settings") settingsOpener = link;
    }

    document.addEventListener("click", rememberSettingsOpener, true);
    return () => document.removeEventListener("click", rememberSettingsOpener, true);
  }, []);

  return null;
}
