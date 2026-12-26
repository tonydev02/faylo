"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, type ReactNode, type SyntheticEvent } from "react";
import { Drawer } from "@/components/ui/drawer";

const DISCARD_MESSAGE = "Discard your unsaved changes and continue?";

// The Categories drawer (#128). Its open state comes from the URL (?selected or ?create), so a category or the
// add form can be linked and reloaded. Closing navigates back to the list URL. The draft guard keeps the rules the
// old inspector had: a form that has changed and not been saved is confirmed before the drawer closes, before a
// form that is not a save submits, and before the browser goes back or the page unloads.
export function CategoryDrawer({
  open,
  size = "default",
  title,
  leading,
  subtitle,
  closeHref,
  children,
}: {
  open: boolean;
  size?: "default" | "form";
  title: string;
  leading?: ReactNode;
  subtitle?: ReactNode;
  closeHref: string;
  children: ReactNode;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const queryKey = searchParams.toString();
  const frameRef = useRef<HTMLDivElement>(null);
  const dirtyFormsRef = useRef(new Set<HTMLFormElement>());
  const restoringHistoryRef = useRef(false);

  function pruneDirty(): boolean {
    for (const form of dirtyFormsRef.current) {
      if (!form.isConnected) dirtyFormsRef.current.delete(form);
    }
    return dirtyFormsRef.current.size > 0;
  }

  function clearDirty() {
    for (const form of dirtyFormsRef.current) delete form.dataset.draftDirty;
    dirtyFormsRef.current.clear();
  }

  // A navigation to a different URL (a save, a close) leaves the old draft behind.
  useEffect(() => {
    clearDirty();
  }, [queryKey]);

  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    const handleDraftSaved = (event: Event) => {
      if (event.target instanceof HTMLFormElement) {
        dirtyFormsRef.current.delete(event.target);
        delete event.target.dataset.draftDirty;
      }
    };
    frame.addEventListener("masterdetaildraftsaved", handleDraftSaved);
    return () => frame.removeEventListener("masterdetaildraftsaved", handleDraftSaved);
  }, []);

  useEffect(() => {
    function guardBackNavigation(event: PopStateEvent) {
      if (restoringHistoryRef.current) {
        restoringHistoryRef.current = false;
        return;
      }
      if (!pruneDirty()) return;
      if (window.confirm(DISCARD_MESSAGE)) {
        clearDirty();
        return;
      }
      event.stopImmediatePropagation();
      restoringHistoryRef.current = true;
      window.history.forward();
    }

    function guardUnload(event: BeforeUnloadEvent) {
      if (!pruneDirty()) return;
      event.preventDefault();
      event.returnValue = "";
    }

    window.addEventListener("popstate", guardBackNavigation, true);
    window.addEventListener("beforeunload", guardUnload);
    return () => {
      window.removeEventListener("popstate", guardBackNavigation, true);
      window.removeEventListener("beforeunload", guardUnload);
    };
  }, []);

  // Returns false when the discard is declined, so the shared drawer shows the dialog again after a native close.
  function requestClose(): boolean | void {
    if (pruneDirty() && !window.confirm(DISCARD_MESSAGE)) return false;
    clearDirty();
    router.push(closeHref, { scroll: false });
  }

  function handleChangeCapture(event: SyntheticEvent<HTMLDivElement>) {
    const target = event.target;
    if (!(target instanceof HTMLElement) || target.closest("[data-draft-ignore=\"true\"]")) return;
    const form = target.closest("form");
    if (!form) return;
    dirtyFormsRef.current.add(form);
    form.dataset.draftDirty = "true";
  }

  function handleSubmitCapture(event: SyntheticEvent<HTMLDivElement>) {
    const form = event.target;
    if (!(form instanceof HTMLFormElement) || form.dataset.draftGuard !== "true") return;
    // A save (budget, rename, archive, add) is not a discard; its success clears the draft.
    if (form.dataset.draftSubmit === "true") return;
    if (!pruneDirty()) return;
    if (!window.confirm(DISCARD_MESSAGE)) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    clearDirty();
  }

  return (
    <div className="cat-form-scope" onChangeCapture={handleChangeCapture} onInputCapture={handleChangeCapture} onSubmitCapture={handleSubmitCapture} ref={frameRef}>
      <Drawer leading={leading} onClose={requestClose} open={open} size={size} subtitle={subtitle} title={title}>{children}</Drawer>
    </div>
  );
}
