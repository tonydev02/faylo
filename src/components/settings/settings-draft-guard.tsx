"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";

const DISCARD_MESSAGE = "Discard your unsaved payment-method changes and continue?";
type DraftValue = { name: string; index: number; value: string | string[]; checked?: boolean };
const dirtyForms = new Map<string, HTMLFormElement>();
const dirtyValues = new Map<string, DraftValue[]>();
let restoringHistory = false;

function findForm(key: string): HTMLFormElement | undefined {
  return Array.from(document.querySelectorAll<HTMLFormElement>("form[data-draft-key]"))
    .find((form) => form.dataset.draftKey === key);
}

type FormValueControl = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

function isFormValueControl(element: Element): element is FormValueControl {
  return element instanceof HTMLInputElement || element instanceof HTMLSelectElement || element instanceof HTMLTextAreaElement;
}

function snapshotForm(form: HTMLFormElement): DraftValue[] {
  const indexes = new Map<string, number>();
  const snapshot: DraftValue[] = [];
  for (const control of Array.from(form.elements)) {
    if (!isFormValueControl(control) || !control.name) continue;
    const index = indexes.get(control.name) ?? 0;
    indexes.set(control.name, index + 1);
    const value = control instanceof HTMLSelectElement && control.multiple
      ? Array.from(control.selectedOptions, (option) => option.value)
      : control.value;
    snapshot.push({
      name: control.name,
      index,
      value,
      ...(control instanceof HTMLInputElement && ["checkbox", "radio"].includes(control.type)
        ? { checked: control.checked }
        : {}),
    });
  }
  return snapshot;
}

export function markSettingsDraft(form: HTMLFormElement) {
  const key = form.dataset.draftKey;
  if (!key) return;
  dirtyForms.set(key, form);
  dirtyValues.set(key, snapshotForm(form));
}

function restoreForm(form: HTMLFormElement, values: DraftValue[]) {
  const controlsByName = new Map<string, FormValueControl[]>();
  for (const control of Array.from(form.elements)) {
    if (!isFormValueControl(control) || !control.name) continue;
    const controls = controlsByName.get(control.name) ?? [];
    controls.push(control);
    controlsByName.set(control.name, controls);
  }

  const selects: HTMLSelectElement[] = [];
  for (const saved of values) {
    const control = controlsByName.get(saved.name)?.[saved.index];
    if (!control || !("value" in control)) continue;
    if (control instanceof HTMLInputElement && saved.checked !== undefined) {
      control.checked = saved.checked;
    } else if (control instanceof HTMLSelectElement && control.multiple && Array.isArray(saved.value)) {
      for (const option of Array.from(control.options)) option.selected = saved.value.includes(option.value);
    } else {
      control.value = Array.isArray(saved.value) ? saved.value[0] ?? "" : saved.value;
    }
    if (control instanceof HTMLSelectElement) selects.push(control);
  }
  for (const select of selects) select.dispatchEvent(new Event("change", { bubbles: true }));
}

// Forgets one form's unsaved draft (for example a section's own Discard button) without touching the other drafts.
export function discardSettingsDraft(key: string) {
  dirtyForms.delete(key);
  dirtyValues.delete(key);
}

export function hasSettingsDrafts(): boolean {
  return dirtyForms.size > 0;
}

export function discardSettingsDrafts() {
  dirtyForms.clear();
  dirtyValues.clear();
}

export function SettingsDraftGuard({ children, resetDraftKey }: { children: ReactNode; resetDraftKey: string | null }) {
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (!resetDraftKey) return;
    const [formKey] = resetDraftKey.split("|");
    const form = findForm(formKey);
    form?.reset();
    dirtyForms.delete(formKey);
    dirtyValues.delete(formKey);
  }, [resetDraftKey]);

  useEffect(() => {
    for (const [key, values] of dirtyValues) {
      const form = findForm(key);
      if (form && form !== dirtyForms.get(key)) {
        restoreForm(form, values);
        dirtyForms.set(key, form);
      }
    }
  });

  useEffect(() => {
    function clearDrafts() {
      discardSettingsDrafts();
    }

    function sectionAnchor(event: globalThis.MouseEvent, target: Element) {
      const anchor = target.closest<HTMLAnchorElement>(".settings-section-nav a[href^='#']");
      if (!anchor) return false;
      const section = document.getElementById(anchor.hash.slice(1));
      if (!section) return false;
      event.preventDefault();
      event.stopImmediatePropagation();
      router.replace(`${pathname}${window.location.search}${anchor.hash}`, { scroll: false });
      section.scrollIntoView({ block: "start" });
      return true;
    }

    function guardNavigation(event: globalThis.MouseEvent) {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const target = event.target;
      if (!(target instanceof Element) || sectionAnchor(event, target)) return;
      const link = target.closest<HTMLAnchorElement>('a[data-confirm-discard="true"]');
      if (!link || link.target === "_blank" || dirtyForms.size === 0) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!window.confirm(DISCARD_MESSAGE)) return;
      clearDrafts();
      const url = new URL(link.href);
      router.push(`${url.pathname}${url.search}${url.hash}`, { scroll: false });
    }

    function guardSubmit(event: SubmitEvent) {
      const form = event.target;
      if (!(form instanceof HTMLFormElement) || !form.hasAttribute("data-discard-guard") || dirtyForms.size === 0) return;
      if (!window.confirm(DISCARD_MESSAGE)) {
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
      clearDrafts();
    }

    function guardBack(event: PopStateEvent) {
      if (restoringHistory) {
        restoringHistory = false;
        return;
      }
      if (dirtyForms.size === 0) return;
      if (window.confirm(DISCARD_MESSAGE)) {
        clearDrafts();
        return;
      }
      event.stopImmediatePropagation();
      restoringHistory = true;
      window.history.forward();
    }

    function guardUnload(event: BeforeUnloadEvent) {
      if (dirtyForms.size === 0) return;
      event.preventDefault();
      event.returnValue = "";
    }

    function markDirty(event: Event) {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const form = target.closest<HTMLFormElement>("form[data-draft-key]");
      if (form) markSettingsDraft(form);
    }

    document.addEventListener("click", guardNavigation, true);
    document.addEventListener("submit", guardSubmit, true);
    document.addEventListener("input", markDirty, true);
    document.addEventListener("change", markDirty, true);
    window.addEventListener("popstate", guardBack, true);
    window.addEventListener("beforeunload", guardUnload);
    return () => {
      document.removeEventListener("click", guardNavigation, true);
      document.removeEventListener("submit", guardSubmit, true);
      document.removeEventListener("input", markDirty, true);
      document.removeEventListener("change", markDirty, true);
      window.removeEventListener("popstate", guardBack, true);
      window.removeEventListener("beforeunload", guardUnload);
    };
  }, [pathname, router]);

  return <>{children}</>;
}
