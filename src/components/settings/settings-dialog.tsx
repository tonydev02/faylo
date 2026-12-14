"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, type MouseEvent, type ReactNode, type SyntheticEvent } from "react";

export function SettingsDialog({ children }: { children: ReactNode }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const dirtyRef = useRef(false);
  const restoringHistoryRef = useRef(false);

  useEffect(() => {
    openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => {
      openerRef.current?.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    if (searchParams.has("methodCreated") || searchParams.has("methodSaved") || searchParams.has("methodArchived")) {
      dirtyRef.current = false;
    }
  }, [searchParams]);

  useEffect(() => {
    function guardNavigation(event: globalThis.MouseEvent) {
      if (!dirtyRef.current || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const target = event.target;
      if (!(target instanceof Element)) return;
      const link = target.closest<HTMLAnchorElement>('a[data-confirm-discard="true"]');
      if (!link || link.target === "_blank") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!window.confirm("Discard your unsaved payment-method changes and continue?")) return;
      dirtyRef.current = false;
      const url = new URL(link.href);
      router.push(`${url.pathname}${url.search}${url.hash}`, { scroll: false });
    }
    function guardBack(event: PopStateEvent) {
      if (restoringHistoryRef.current) {
        restoringHistoryRef.current = false;
        return;
      }
      if (!dirtyRef.current) return;
      if (window.confirm("Discard your unsaved payment-method changes and continue?")) {
        dirtyRef.current = false;
        return;
      }
      event.stopImmediatePropagation();
      restoringHistoryRef.current = true;
      window.history.forward();
    }
    function guardUnload(event: BeforeUnloadEvent) {
      if (!dirtyRef.current) return;
      event.preventDefault();
      event.returnValue = "";
    }
    document.addEventListener("click", guardNavigation, true);
    window.addEventListener("popstate", guardBack, true);
    window.addEventListener("beforeunload", guardUnload);
    return () => {
      document.removeEventListener("click", guardNavigation, true);
      window.removeEventListener("popstate", guardBack, true);
      window.removeEventListener("beforeunload", guardUnload);
    };
  }, [router]);

  function close() {
    if (dirtyRef.current && !window.confirm("Discard your unsaved payment-method changes and close Settings?")) return;
    dirtyRef.current = false;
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
    if (!(target instanceof HTMLElement) || !target.closest("form[data-draft-guard='true']")) return;
    dirtyRef.current = true;
  }

  return (
    <dialog aria-labelledby="settings-dialog-title" className="settings-dialog" onCancel={handleCancel} onClick={handleBackdropClick} onChange={handleChange} ref={dialogRef}>
      <div className="settings-dialog-bar">
        <p id="settings-dialog-title">Settings</p>
        <button aria-label="Close Settings" className="settings-dialog-close" onClick={close} type="button"><span aria-hidden="true">×</span></button>
      </div>
      <div className="settings-dialog-content">{children}</div>
    </dialog>
  );
}
