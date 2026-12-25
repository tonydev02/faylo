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
      // The Settings links are /settings and /settings#transactions (Categories, Transactions); both open the dialog.
      if (!link || new URL(link.href).pathname !== "/settings") return;
      // The avatar menu closes when Settings is chosen, so focus goes back to the menu's trigger (#166, F51).
      const menuTrigger = link.closest("#account-menu") ? document.querySelector<HTMLElement>('[aria-controls="account-menu"]') : null;
      settingsOpener = menuTrigger ?? link;
    }

    document.addEventListener("click", rememberSettingsOpener, true);
    return () => document.removeEventListener("click", rememberSettingsOpener, true);
  }, []);

  return null;
}
