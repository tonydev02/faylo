"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type SyntheticEvent } from "react";
import { registerBackGuard } from "@/components/back-guard";
import { DISCARD_MESSAGE } from "@/lib/forms/draft-rules";
import { formDiffersFromServerValues } from "@/lib/forms/draft-snapshot";

// The list and the inspector of a master-detail page. The inspector is a drawer that lays over the list (#132), and the
// page scrolls, not a list element (#131), so the scroll position is the window's scrollY.
export function MasterDetailFrame({
  list,
  inspector,
  inspectorOpen,
  listLabel,
  className,
}: {
  list: ReactNode;
  inspector: ReactNode;
  inspectorOpen: boolean;
  listLabel: string;
  // Page-specific layout hook. The Transactions page (#131) lays the list out at full width while no row is open.
  className?: string;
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
  const scrollFrameRef = useRef(0);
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
      if (!window.confirm(DISCARD_MESSAGE)) {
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
      if (!window.confirm(DISCARD_MESSAGE)) {
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
      clearDraftForms();
    }

    function guardBackNavigation(): boolean {
      if (!hasDraftEdits()) return false;
      if (!window.confirm(DISCARD_MESSAGE)) return true;
      clearDraftForms();
      return false;
    }

    function guardUnload(event: globalThis.BeforeUnloadEvent) {
      if (!hasDraftEdits()) return;
      event.preventDefault();
      event.returnValue = "";
    }

    document.addEventListener("click", guardExternalNavigation, true);
    document.addEventListener("submit", guardExternalSubmit, true);
    const unregisterBackGuard = registerBackGuard(guardBackNavigation);
    window.addEventListener("beforeunload", guardUnload);
    return () => {
      document.removeEventListener("click", guardExternalNavigation, true);
      document.removeEventListener("submit", guardExternalSubmit, true);
      unregisterBackGuard();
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
  // After a save the page returns to its scroll position (listScroll), and the parameter leaves the URL. The replace is sent in the
  // same commit as the new URL: sent a frame later, it would discard a close the owner pressed in between (#219). Only the scroll
  // waits for the frame; removing the parameter runs this effect again and must not cancel it.
  useLayoutEffect(() => {
    if (!restoreScroll || !/^\d{1,7}$/.test(restoreScroll)) return;
    const scrollTop = Number(restoreScroll);
    if (!Number.isSafeInteger(scrollTop) || scrollTop > 1_000_000) return;
    window.cancelAnimationFrame(scrollFrameRef.current);
    scrollFrameRef.current = window.requestAnimationFrame(() => window.scrollTo({ top: scrollTop, behavior: "instant" }));
    const url = new URL(window.location.href);
    url.searchParams.delete("listScroll");
    router.replace(`${url.pathname}${url.search}${url.hash}`, { scroll: false });
  }, [restoreScroll, router]);

  useEffect(() => () => window.cancelAnimationFrame(scrollFrameRef.current), []);

  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;
    const list = frame.querySelector<HTMLElement>(".master-detail-list");
    if (!list) return;
    const selectedId = searchParams.get("selected");
    if (inspectorOpen) {
      if (!wasInspectorOpenRef.current || previousSelectionRef.current !== selectedId) {
        frame.querySelector<HTMLElement>(".app-drawer-head h2")?.focus({ preventScroll: true });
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
  }, [inspectorOpen, queryKey, searchParams]);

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
      if (scrollField) scrollField.value = String(Math.max(0, Math.round(window.scrollY)));
      return;
    }
    if (form.dataset.preserveDraft === "true") {
      preserveDraftRef.current = true;
      return;
    }
    if (!hasDraftEdits()) return;
    if (!window.confirm(DISCARD_MESSAGE)) {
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
      {inspector}
    </div>
  );
}
