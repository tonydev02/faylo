"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, type MouseEvent as ReactMouseEvent, type ReactNode, type SyntheticEvent } from "react";
import { registerBackGuard } from "@/components/back-guard";
import { DrawerPreviewProvider } from "@/components/categories/drawer-preview";
import { Drawer } from "@/components/ui/drawer";
import { DISCARD_MESSAGE } from "@/lib/forms/draft-rules";
import { formDiffersFromServerValues } from "@/lib/forms/draft-snapshot";


// The guarded forms of the drawer's frame that are not inside an ignored region (#154).
function draftGuardedForms(frame: HTMLElement | null): HTMLFormElement[] {
  return Array.from(frame?.querySelectorAll<HTMLFormElement>("form[data-draft-guard='true']") ?? [])
    .filter((form) => !form.closest("[data-draft-ignore='true']"));
}

// The owner accepted the discard: the drafts are dropped and the forms are not asked about again.
function acceptDiscard(dirty: Set<HTMLFormElement>, frame: HTMLElement | null, discarded: WeakSet<HTMLFormElement>) {
  for (const form of dirty) delete form.dataset.draftDirty;
  dirty.clear();
  for (const form of draftGuardedForms(frame)) discarded.add(form);
}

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
  // The element to focus once the drawer closes (#200 W14): a refusal's link names the expander of the parent it opens.
  const focusAfterCloseRef = useRef<string | null>(null);
  // Forms whose discard the owner accepted: their values still differ from the server's, so they do not ask again.
  const discardedFormsRef = useRef(new WeakSet<HTMLFormElement>());

  function pruneDirty(): boolean {
    for (const form of dirtyFormsRef.current) {
      if (!form.isConnected) dirtyFormsRef.current.delete(form);
    }
    if (dirtyFormsRef.current.size > 0) return true;
    // An edit typed before hydration never reached the change handlers, so a form that already differs from its
    // server-rendered values is a draft (#154, as the account drawer and the master-detail frame compare).
    return draftGuardedForms(frameRef.current).some((form) => !discardedFormsRef.current.has(form) && formDiffersFromServerValues(form));
  }

  function clearDirty() {
    for (const form of dirtyFormsRef.current) delete form.dataset.draftDirty;
    dirtyFormsRef.current.clear();
  }

  function discardAccepted() {
    acceptDiscard(dirtyFormsRef.current, frameRef.current, discardedFormsRef.current);
  }

  // After the drawer closes, focus moves to the element a link named (W14). React has run the drawer's own cleanup by then.
  useEffect(() => {
    if (open) return;
    const id = focusAfterCloseRef.current;
    if (!id) return;
    focusAfterCloseRef.current = null;
    document.getElementById(id)?.focus();
  }, [open]);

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
        acceptDiscard(dirtyFormsRef.current, frameRef.current, discardedFormsRef.current);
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

    const unregisterBackGuard = registerBackGuard(guardBackNavigation);
    window.addEventListener("beforeunload", guardUnload);
    return () => {
      unregisterBackGuard();
      window.removeEventListener("beforeunload", guardUnload);
    };
  }, []);

  // Returns false when the discard is declined, so the shared drawer shows the dialog again after a native close.
  function requestClose(): boolean | void {
    if (pruneDirty() && !window.confirm(DISCARD_MESSAGE)) return false;
    discardAccepted();
    router.push(closeHref, { scroll: false });
  }

  // "Category transactions" leaves the page: an unsaved draft asks first (#200 W13). Other links here keep their behaviour.
  function handleClickCapture(event: ReactMouseEvent<HTMLDivElement>) {
    if (event.target instanceof Element) {
      focusAfterCloseRef.current = event.target.closest("[data-focus-after-close]")?.getAttribute("data-focus-after-close") ?? null;
    }
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (!(event.target instanceof Element) || !event.target.closest("a.cat-drawer-link") || !pruneDirty()) return;
    if (window.confirm(DISCARD_MESSAGE)) {
      discardAccepted();
      return;
    }
    event.preventDefault();
    event.stopPropagation();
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
    discardAccepted();
  }

  return (
    <div className="cat-form-scope" onChangeCapture={handleChangeCapture} onClickCapture={handleClickCapture} onInputCapture={handleChangeCapture} onSubmitCapture={handleSubmitCapture} ref={frameRef}>
      <DrawerPreviewProvider queryKey={queryKey}>
        <Drawer leading={leading} onClose={requestClose} open={open} size={size} subtitle={subtitle} title={title}>{children}</Drawer>
      </DrawerPreviewProvider>
    </div>
  );
}
