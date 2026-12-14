"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, type MouseEvent, type ReactNode, type SyntheticEvent } from "react";
import { discardSettingsDrafts, hasSettingsDrafts, markSettingsDraft, SettingsDraftGuard } from "@/components/settings/settings-draft-guard";
import { getSettingsOpener } from "@/components/settings/settings-opener-tracker";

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

  function close() {
    if (hasSettingsDrafts()) {
      if (!window.confirm("Discard your unsaved payment-method changes and close Settings?")) return;
      discardSettingsDrafts();
    }
    router.back();
  }

  function handleCancel(event: SyntheticEvent<HTMLDialogElement>) {
    event.preventDefault();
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
          <button aria-label="Close Settings" className="settings-dialog-close" onClick={close} type="button"><span aria-hidden="true">×</span></button>
        </div>
        <div className="settings-dialog-content">{children}</div>
      </dialog>
    </SettingsDraftGuard>
  );
}
