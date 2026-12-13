"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode, type SyntheticEvent } from "react";

export function MasterDetailFrame({
  list,
  inspector,
  inspectorOpen,
  listLabel,
  inspectorLabel,
}: {
  list: ReactNode;
  inspector: ReactNode;
  inspectorOpen: boolean;
  listLabel: string;
  inspectorLabel: string;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const queryKey = searchParams.toString();
  const restoreScroll = searchParams.get("listScroll");
  const [draftDirty, setDraftDirty] = useState(false);
  const draftDirtyRef = useRef(false);
  const preserveDraftRef = useRef(false);
  const wasInspectorOpenRef = useRef(false);
  const previousSelectionRef = useRef<string | null>(null);
  const restorePopStateRef = useRef(false);

  useEffect(() => {
    draftDirtyRef.current = draftDirty;
  }, [draftDirty]);

  useEffect(() => {
    function guardExternalNavigation(event: globalThis.MouseEvent) {
      if (!draftDirtyRef.current || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const target = event.target;
      if (!(target instanceof Element)) return;
      const link = target.closest<HTMLAnchorElement>('a[data-confirm-discard="true"]');
      const button = target.closest<HTMLButtonElement>('button[data-confirm-discard="true"]');
      if ((!link && !button) || (link && link.target === "_blank")) return;
      event.preventDefault();
      if (!window.confirm("Discard your unsaved changes and continue?")) {
        event.stopImmediatePropagation();
        return;
      }
      draftDirtyRef.current = false;
      setDraftDirty(false);
      if (link) {
        const url = new URL(link.href);
        router.push(`${url.pathname}${url.search}${url.hash}`, { scroll: false });
      }
    }

    function guardExternalSubmit(event: globalThis.SubmitEvent) {
      const form = event.target;
      if (!(form instanceof HTMLFormElement) || form.closest(".master-detail-frame") || form.dataset.draftGuard !== "true" || !draftDirtyRef.current) return;
      if (!window.confirm("Discard your unsaved changes and continue?")) {
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
      draftDirtyRef.current = false;
      setDraftDirty(false);
    }

    function guardBackNavigation(event: globalThis.PopStateEvent) {
      if (restorePopStateRef.current) {
        restorePopStateRef.current = false;
        return;
      }
      if (!draftDirtyRef.current) return;
      if (window.confirm("Discard your unsaved changes and continue?")) {
        draftDirtyRef.current = false;
        setDraftDirty(false);
        return;
      }
      event.stopImmediatePropagation();
      restorePopStateRef.current = true;
      window.history.forward();
    }

    function guardUnload(event: globalThis.BeforeUnloadEvent) {
      if (!draftDirtyRef.current) return;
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
  }, [router]);

  useEffect(() => {
    if (preserveDraftRef.current) {
      preserveDraftRef.current = false;
      if (new URLSearchParams(queryKey).has("create")) return;
    }
    draftDirtyRef.current = false;
    setDraftDirty(false);
  }, [queryKey]);
  useEffect(() => {
    if (!restoreScroll || !/^\d{1,7}$/.test(restoreScroll)) return;
    const scrollTop = Number(restoreScroll);
    if (!Number.isSafeInteger(scrollTop) || scrollTop > 1_000_000) return;
    const frame = window.requestAnimationFrame(() => {
      const list = document.querySelector<HTMLElement>("[data-master-list-scroll]");
      if (list) list.scrollTop = scrollTop;
      const url = new URL(window.location.href);
      url.searchParams.delete("listScroll");
      router.replace(`${url.pathname}${url.search}${url.hash}`, { scroll: false });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [restoreScroll, router]);

  useEffect(() => {
    const selectedId = searchParams.get("selected");
    if (inspectorOpen) {
      if (!wasInspectorOpenRef.current || previousSelectionRef.current !== selectedId) {
        document.querySelector<HTMLElement>("[data-inspector-heading]")?.focus({ preventScroll: true });
      }
      wasInspectorOpenRef.current = true;
      previousSelectionRef.current = selectedId;
      return;
    }
    if (!wasInspectorOpenRef.current) return;
    if (previousSelectionRef.current) {
      document.querySelector<HTMLElement>(`[data-master-item-id="${previousSelectionRef.current}"]`)?.focus({ preventScroll: true });
    } else {
      document.querySelector<HTMLElement>("[data-master-list-focus]")?.focus({ preventScroll: true });
    }
    wasInspectorOpenRef.current = false;
    previousSelectionRef.current = null;
  }, [inspectorOpen, queryKey, searchParams]);

  function handleChangeCapture(event: SyntheticEvent<HTMLDivElement>) {
    const target = event.target;
    if (!(target instanceof HTMLElement) || target.closest("[data-draft-ignore=\"true\"]")) return;
    if (target.closest("form")) {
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
        scrollField.value = String(Math.max(0, Math.round(list?.scrollTop ?? 0)));
      }
      return;
    }
    if (form.dataset.preserveDraft === "true") {
      preserveDraftRef.current = true;
      return;
    }
    if (!draftDirtyRef.current) return;
    if (!window.confirm("Discard your unsaved changes and continue?")) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    draftDirtyRef.current = false;
    setDraftDirty(false);
  }



  return (
    <div
      className={`master-detail-frame${inspectorOpen ? " is-inspector-open" : ""}`}
      data-inspector-open={inspectorOpen ? "true" : "false"}
      onChangeCapture={handleChangeCapture}
      onInputCapture={handleChangeCapture}
      onSubmitCapture={handleSubmitCapture}
    >
      <section aria-label={listLabel} className="master-detail-list">
        {list}
      </section>
      <aside aria-label={inspectorLabel} className="master-detail-inspector">
        {inspector}
      </aside>
    </div>
  );
}
