"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, type MouseEvent, type ReactNode, type SyntheticEvent } from "react";
import { discardSettingsDrafts, markSettingsDraft, SettingsDraftGuard, settingsDraftKeys } from "@/components/settings/settings-draft-guard";
import { getSettingsOpener } from "@/components/settings/settings-opener-tracker";
import { discardMessageFor } from "@/lib/forms/draft-rules";

// The space kept above a section that a hash (#transactions) scrolls the dialog body to (the body padding).
const SECTION_TOP_GAP_PX = 24;

export function SettingsDialog({ children, resetDraftKey }: { children: ReactNode; resetDraftKey: string | null }) {
  const router = useRouter();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    openerRef.current = getSettingsOpener() ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    const dialog = dialogRef.current;
    if (!dialog) return;
    const activeDialog = dialog;
    if (!activeDialog.open) activeDialog.showModal();
    // A jump from the Categories or Transactions link opens the dialog at its section (#transactions is kept, #166).
    const hash = window.location.hash.slice(1);
    const section = hash ? activeDialog.querySelector<HTMLElement>(`section.settings-section#${CSS.escape(hash)}`) : null;
    const body = activeDialog.querySelector<HTMLElement>(".settings-dialog-content");
    if (section && body) {
      body.scrollTop += section.getBoundingClientRect().top - body.getBoundingClientRect().top - SECTION_TOP_GAP_PX;
    }

    function keepTabInside(event: KeyboardEvent) {
      if (event.key !== "Tab" || !activeDialog.open) return;
      const focusable = [...activeDialog.querySelectorAll<HTMLElement>(
        "a[href], button, input:not([type='hidden']), select, textarea, summary, [contenteditable='true'], [tabindex]",
      )].filter((element) => (
        element.tabIndex >= 0
        && !element.matches(":disabled")
        && getComputedStyle(element).visibility !== "hidden"
        && element.getClientRects().length > 0
      ));
      const first = focusable[0];
      const last = focusable.at(-1);
      if (!first || !last) return;
      const active = document.activeElement;
      if (!activeDialog.contains(active)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", keepTabInside, true);
    return () => {
      document.removeEventListener("keydown", keepTabInside, true);
      openerRef.current?.focus({ preventScroll: true });
    };
  }, []);

  // Closing discards every unsaved draft, so the prompt names them (B3): the reporting period, a payment-method draft,
  // or the generic wording when both are dirty.
  function close() {
    const keys = settingsDraftKeys();
    if (keys.length > 0) {
      if (!window.confirm(discardMessageFor(keys, "close"))) return;
      discardSettingsDrafts();
    }
    router.back();
  }

  // Escape. A cancel from the add, rename or archive drawer (a dialog nested in this one) bubbles here; the drawer has
  // already handled it, so only the dialog's own cancel closes Settings (#166).
  function handleCancel(event: SyntheticEvent<HTMLDialogElement>) {
    event.preventDefault();
    if (event.target !== event.currentTarget) return;
    close();
  }

  function handleBackdropClick(event: MouseEvent<HTMLDialogElement>) {
    if (event.target === event.currentTarget) close();
  }

  function handleChange(event: SyntheticEvent<HTMLDialogElement>) {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    const form = target.closest<HTMLFormElement>("form[data-draft-key]");
    if (form) markSettingsDraft(form);
  }

  return (
    <SettingsDraftGuard resetDraftKey={resetDraftKey}>
      <dialog aria-labelledby="settings-dialog-title" className="settings-dialog" onCancel={handleCancel} onChange={handleChange} onClick={handleBackdropClick} ref={dialogRef}>
        <div className="settings-dialog-bar">
          <p id="settings-dialog-title">Settings</p>
          <button aria-label="Close Settings" className="settings-dialog-close" onClick={close} type="button">
            <svg aria-hidden="true" fill="none" focusable="false" height="20" stroke="currentColor" strokeLinecap="round" strokeWidth="1.8" viewBox="0 0 24 24" width="20"><path d="M6 6l12 12M18 6 6 18" /></svg>
          </button>
        </div>
        <div className="settings-dialog-content">{children}</div>
      </dialog>
    </SettingsDraftGuard>
  );
}
