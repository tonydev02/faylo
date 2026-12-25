"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ReactNode, type SyntheticEvent } from "react";
import { formDiffersFromServerValues } from "@/lib/forms/draft-snapshot";

export function MasterDetailFrame({
  list,
  inspector,
  inspectorOpen,
  listLabel,
  inspectorLabel,
  className,
  pageScroll = false,
  overlayInspector = false,
}: {
  list: ReactNode;
  inspector: ReactNode;
  inspectorOpen: boolean;
  listLabel: string;
  inspectorLabel: string;
  // Page-specific layout hook. The Transactions page (#131) lays the list out at full width while no row is open.
  className?: string;
  // Opt-in (#131): the page, not a list element, scrolls. The scroll position is then the window's scrollY.
  pageScroll?: boolean;
  // Opt-in (#132): the inspector is a drawer that lays over the list, so the frame has no side column for it. Its heading is
  // the drawer's title.
  overlayInspector?: boolean;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const queryKey = searchParams.toString();
  const restoreScroll = searchParams.get("listScroll");
  const [draftDirty, setDraftDirty] = useState(false);
  const draftDirtyRef = useRef(false);
  const dirtyFormsRef = useRef(new Set<HTMLFormElement>());
  const frameRef = useRef<HTMLDivElement>(null);
  const preserveDraftRef = useRef(false);
  const wasInspectorOpenRef = useRef(false);
  const previousSelectionRef = useRef<string | null>(null);
  const restorePopStateRef = useRef(false);
  const clearDraftForms = useCallback(() => {
    for (const form of dirtyFormsRef.current) delete form.dataset.draftDirty;
    dirtyFormsRef.current.clear();
    draftDirtyRef.current = false;
    setDraftDirty(false);
  }, []);

  useEffect(() => {
    draftDirtyRef.current = draftDirty;
  }, [draftDirty]);

  // A guarded form can hydrate after the mount-time scan, so an edit typed before its hydration is only visible when the
  // decision is made: compare the forms with their server-rendered values (#154).
  const hasDraftEdits = useCallback((): boolean => {
    if (draftDirtyRef.current) return true;
    const frame = frameRef.current;
    if (!frame) return false;
    return Array.from(frame.querySelectorAll<HTMLFormElement>("form[data-draft-guard='true']"))
      .some((form) => !form.closest("[data-draft-ignore='true']") && formDiffersFromServerValues(form));
  }, []);

  useEffect(() => {
    function guardExternalNavigation(event: globalThis.MouseEvent) {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const target = event.target;
      if (!(target instanceof Element)) return;
      const link = target.closest<HTMLAnchorElement>('a[data-confirm-discard="true"]');
      const button = target.closest<HTMLButtonElement>('button[data-confirm-discard="true"]');
      if ((!link && !button) || (link && link.target === "_blank") || !hasDraftEdits()) return;
      event.preventDefault();
      if (!window.confirm("Discard your unsaved changes and continue?")) {
        event.stopImmediatePropagation();
        return;
      }
      clearDraftForms();
      if (link) {
        const url = new URL(link.href);
        router.push(`${url.pathname}${url.search}${url.hash}`, { scroll: false });
      }
    }

    function guardExternalSubmit(event: globalThis.SubmitEvent) {
      const form = event.target;
      // A sign-out asks once, in its own submit handler (SignOutForm), so the document listener leaves it alone (#154).
      if (!(form instanceof HTMLFormElement) || form.closest(".master-detail-frame") || form.dataset.draftGuard !== "true" || form.hasAttribute("data-discard-guard") || !hasDraftEdits()) return;
      if (!window.confirm("Discard your unsaved changes and continue?")) {
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
      clearDraftForms();
    }

    function guardBackNavigation(event: globalThis.PopStateEvent) {
      if (restorePopStateRef.current) {
        restorePopStateRef.current = false;
        return;
      }
      if (!hasDraftEdits()) return;
      if (window.confirm("Discard your unsaved changes and continue?")) {
        clearDraftForms();
        return;
      }
      event.stopImmediatePropagation();
      restorePopStateRef.current = true;
      window.history.forward();
    }

    function guardUnload(event: globalThis.BeforeUnloadEvent) {
      if (!hasDraftEdits()) return;
      event.preventDefault();
      event.returnValue = "";
    }

    document.addEventListener("click", guardExternalNavigation, true);
    document.addEventListener("submit", guardExternalSubmit, true);
    window.addEventListener("popstate", guardBackNavigation, true);
    window.addEventListener("beforeunload", guardUnload);
    return () => {
      document.removeEventListener("click", guardExternalNavigation, true);
      document.removeEventListener("submit", guardExternalSubmit, true);
      window.removeEventListener("popstate", guardBackNavigation, true);
      window.removeEventListener("beforeunload", guardUnload);
    };
  }, [clearDraftForms, hasDraftEdits, router]);

  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    const syncDraftState = () => {
      for (const form of dirtyFormsRef.current) {
        if (!form.isConnected || !frame.contains(form)) dirtyFormsRef.current.delete(form);
      }
      const dirty = dirtyFormsRef.current.size > 0;
      draftDirtyRef.current = dirty;
      setDraftDirty(dirty);
    };
    const handleDraftSaved = (event: Event) => {
      if (event.target instanceof HTMLFormElement) {
        dirtyFormsRef.current.delete(event.target);
        delete event.target.dataset.draftDirty;
      }
      syncDraftState();
    };
    const observer = new MutationObserver(syncDraftState);
    observer.observe(frame, { childList: true, subtree: true });
    // An edit made before React hydrated never reached the change handlers, so a form that already differs from its
    // server-rendered values is dirty from the start (#154).
    for (const form of frame.querySelectorAll<HTMLFormElement>("form[data-draft-guard='true']")) {
      if (form.closest("[data-draft-ignore='true']") || !formDiffersFromServerValues(form)) continue;
      dirtyFormsRef.current.add(form);
      form.dataset.draftDirty = "true";
    }
    syncDraftState();
    frame.addEventListener("masterdetaildraftsaved", handleDraftSaved);
    return () => {
      observer.disconnect();
      frame.removeEventListener("masterdetaildraftsaved", handleDraftSaved);
    };
  }, []);

  useEffect(() => {
    if (preserveDraftRef.current) {
      preserveDraftRef.current = false;
      if (new URLSearchParams(queryKey).has("create")) return;
    }
    clearDraftForms();
  }, [clearDraftForms, queryKey]);
  useEffect(() => {
    if (!restoreScroll || !/^\d{1,7}$/.test(restoreScroll)) return;
    const scrollTop = Number(restoreScroll);
    if (!Number.isSafeInteger(scrollTop) || scrollTop > 1_000_000) return;
    const frame = window.requestAnimationFrame(() => {
      if (pageScroll) {
        window.scrollTo({ top: scrollTop, behavior: "instant" });
      } else {
        const list = document.querySelector<HTMLElement>("[data-master-list-scroll]");
        if (list) list.scrollTop = scrollTop;
      }
      const url = new URL(window.location.href);
      url.searchParams.delete("listScroll");
      router.replace(`${url.pathname}${url.search}${url.hash}`, { scroll: false });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [pageScroll, restoreScroll, router]);

  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    const list = frame.querySelector<HTMLElement>(".master-detail-list");
    if (!list) return;
    const selectedId = searchParams.get("selected");
    if (inspectorOpen) {
      if (!wasInspectorOpenRef.current || previousSelectionRef.current !== selectedId) {
        frame.querySelector<HTMLElement>(overlayInspector ? ".app-drawer-head h2" : "[data-inspector-heading]")?.focus({ preventScroll: true });
      }
      wasInspectorOpenRef.current = true;
      previousSelectionRef.current = selectedId;
      return;
    }
    if (!wasInspectorOpenRef.current) return;
    let selectedTarget: HTMLElement | null = null;
    if (previousSelectionRef.current) {
      for (const candidate of list.querySelectorAll<HTMLElement>("[data-master-item-id]")) {
        if (candidate.dataset.masterItemId === previousSelectionRef.current) {
          selectedTarget = candidate;
          break;
        }
      }
    }
    const fallback = list.querySelector<HTMLElement>("[data-master-list-focus]") ?? list;
    (selectedTarget ?? fallback).focus({ preventScroll: true });
    wasInspectorOpenRef.current = false;
    previousSelectionRef.current = null;
  }, [inspectorOpen, overlayInspector, queryKey, searchParams]);

  function handleChangeCapture(event: SyntheticEvent<HTMLDivElement>) {
    const target = event.target;
    if (!(target instanceof HTMLElement) || target.closest("[data-draft-ignore=\"true\"]")) return;
    const form = target.closest("form");
    if (form) {
      dirtyFormsRef.current.add(form);
      form.dataset.draftDirty = "true";
      draftDirtyRef.current = true;
      setDraftDirty(true);
    }
  }

  function handleSubmitCapture(event: SyntheticEvent<HTMLDivElement>) {
    const form = event.target;
    if (!(form instanceof HTMLFormElement) || form.dataset.draftGuard !== "true") return;
    if (form.dataset.draftSubmit === "true" || form.dataset.draftReview === "true") {
      const scrollField = form.querySelector<HTMLInputElement>('input[name="returnScrollTop"]');
      if (scrollField) {
        const list = document.querySelector<HTMLElement>("[data-master-list-scroll]");
        const position = pageScroll ? window.scrollY : (list?.scrollTop ?? 0);
        scrollField.value = String(Math.max(0, Math.round(position)));
      }
      return;
    }
    if (form.dataset.preserveDraft === "true") {
      preserveDraftRef.current = true;
      return;
    }
    if (!hasDraftEdits()) return;
    if (!window.confirm("Discard your unsaved changes and continue?")) {
      // A period picker that the owner refused goes back to the period on screen (#103).
      if (form.dataset.draftResetOnCancel === "true") form.reset();
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    clearDraftForms();
  }



  return (
    <div
      ref={frameRef}
      className={`master-detail-frame${className ? ` ${className}` : ""}${inspectorOpen ? " is-inspector-open" : ""}`}
      data-inspector-open={inspectorOpen ? "true" : "false"}
      onChangeCapture={handleChangeCapture}
      onInputCapture={handleChangeCapture}
      onSubmitCapture={handleSubmitCapture}
    >
      <section aria-label={listLabel} className="master-detail-list" tabIndex={-1}>
        {list}
      </section>
      {overlayInspector ? inspector : (
        <aside aria-label={inspectorLabel} className="master-detail-inspector">
          {inspector}
        </aside>
      )}
    </div>
  );
}
