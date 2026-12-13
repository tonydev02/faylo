"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode, type SyntheticEvent } from "react";

export function MasterDetailFrame({
  list,
  inspector,
  inspectorOpen,
}: {
  list: ReactNode;
  inspector: ReactNode;
  inspectorOpen: boolean;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const queryKey = searchParams.toString();
  const [draftDirty, setDraftDirty] = useState(false);
  const draftDirtyRef = useRef(false);
  const preserveDraftRef = useRef(false);
  const wasInspectorOpenRef = useRef(false);
  const previousSelectionRef = useRef<string | null>(null);

  useEffect(() => {
    draftDirtyRef.current = draftDirty;
  }, [draftDirty]);

  useEffect(() => {
    function guardExternalNavigation(event: globalThis.MouseEvent) {
      if (!draftDirtyRef.current || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const target = event.target;
      if (!(target instanceof Element)) return;
      const link = target.closest<HTMLAnchorElement>('a[data-confirm-discard="true"]');
      if (!link || link.target === "_blank") return;
      event.preventDefault();
      if (!window.confirm("Discard your unsaved changes and continue?")) return;
      setDraftDirty(false);
      const url = new URL(link.href);
      router.push(`${url.pathname}${url.search}${url.hash}`, { scroll: false });
    }
    document.addEventListener("click", guardExternalNavigation, true);
    return () => document.removeEventListener("click", guardExternalNavigation, true);
  }, [router]);

  useEffect(() => {
    if (preserveDraftRef.current) {
      preserveDraftRef.current = false;
      return;
    }
    setDraftDirty(false);
  }, [queryKey]);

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
    if (target.closest("form")) setDraftDirty(true);
  }

  function handleSubmitCapture(event: SyntheticEvent<HTMLDivElement>) {
    const form = event.target;
    if (!(form instanceof HTMLFormElement) || form.dataset.draftGuard !== "true") return;
    if (form.dataset.preserveDraft === "true") {
      preserveDraftRef.current = true;
      return;
    }
    if (draftDirty && !window.confirm("Discard your unsaved changes and continue?")) {
      event.preventDefault();
      return;
    }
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
      <section aria-label="Transaction list" className="master-detail-list">
        {list}
      </section>
      <aside aria-label="Transaction inspector" className="master-detail-inspector">
        {inspector}
      </aside>
    </div>
  );
}
