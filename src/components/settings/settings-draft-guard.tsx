"use client";

import { usePathname, useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";
import { discardMessageFor, draftKeysEndedBy, draftsMatch, type DraftValue } from "@/lib/forms/draft-rules";
import { isFormValueControl, snapshotFormValues, type FormValueControl } from "@/lib/forms/draft-snapshot";
import { registerBackGuard } from "@/components/back-guard";

// Unsaved drafts only: a form is listed here while its values differ from its saved (baseline) values.
const dirtyForms = new Map<string, HTMLFormElement>();
const dirtyValues = new Map<string, DraftValue[]>();
// The values each form was rendered with, per draft key, and the element they were taken from.
const baselineValues = new Map<string, DraftValue[]>();
const baselineForms = new Map<string, HTMLFormElement>();

function confirmDiscard(): boolean {
  return window.confirm(discardMessageFor(Array.from(dirtyForms.keys())));
}

function findForm(key: string): HTMLFormElement | undefined {
  return Array.from(document.querySelectorAll<HTMLFormElement>("form[data-draft-key]"))
    .find((form) => form.dataset.draftKey === key);
}

// A form is dirty only while it differs from its saved values: changing a control and changing it back is clean.
export function markSettingsDraft(form: HTMLFormElement) {
  const key = form.dataset.draftKey;
  if (!key) return;
  const values = snapshotFormValues(form);
  const saved = baselineValues.get(key);
  if (saved && draftsMatch(values, saved)) {
    dirtyForms.delete(key);
    dirtyValues.delete(key);
    return;
  }
  dirtyForms.set(key, form);
  dirtyValues.set(key, values);
}

function restoreForm(form: HTMLFormElement, values: DraftValue[]) {
  const controlsByName = new Map<string, FormValueControl[]>();
  for (const control of Array.from(form.elements)) {
    if (!isFormValueControl(control) || !control.name) continue;
    const controls = controlsByName.get(control.name) ?? [];
    controls.push(control);
    controlsByName.set(control.name, controls);
  }

  // Selects, checkboxes and radios are announced with a native change event after they are restored, so listeners on
  // the form (React state included) see the restored values.
  const announced: FormValueControl[] = [];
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
    if (control instanceof HTMLSelectElement || (control instanceof HTMLInputElement && ["checkbox", "radio"].includes(control.type))) {
      announced.push(control);
    }
  }
  for (const control of announced) control.dispatchEvent(new Event("change", { bubbles: true }));
}

// Browser Back or Forward with an unsaved draft asks first (#166, #219). Registered once, when this module loads, and the root
// layout mounts SettingsBackGuard so that happens before the app router hydrates (see back-guard.tsx). An effect-level guard was
// not reliable here: Next re-renders the intercepted Settings route during the same event and the effect re-subscribes.
function guardBackNavigation(): boolean {
  if (dirtyForms.size === 0) return false;
  if (!confirmDiscard()) return true;
  discardSettingsDrafts();
  return false;
}

// HMR re-runs this module; the guard from the previous evaluation is replaced, never doubled.
const BACK_GUARD_SLOT = "__fayloSettingsBackGuard";
if (typeof window !== "undefined") {
  const slot = window as unknown as Record<string, (() => void) | undefined>;
  slot[BACK_GUARD_SLOT]?.();
  slot[BACK_GUARD_SLOT] = registerBackGuard(guardBackNavigation);
}

// Mounted once by the root layout. It renders nothing; its job is to load this module (and register the Back guard)
// before the app router hydrates.
export function SettingsBackGuard() {
  return null;
}

// Forgets one form's unsaved draft (for example a section's own Discard button) without touching the other drafts.
export function discardSettingsDraft(key: string) {
  dirtyForms.delete(key);
  dirtyValues.delete(key);
}

export function hasSettingsDrafts(): boolean {
  return dirtyForms.size > 0;
}

// The keys of every unsaved draft, for a prompt that names them (the Payment methods drawers, #165).
export function settingsDraftKeys(): string[] {
  return Array.from(dirtyForms.keys());
}

// A form that mounts (a drawer opened again) starts from its own values as the saved baseline, so an unchanged form is
// never dirty. Any draft left under the same key is dropped (the drawer closes only after its draft is decided).
export function registerSettingsDraft(form: HTMLFormElement) {
  const key = form.dataset.draftKey;
  if (!key) return;
  baselineForms.set(key, form);
  baselineValues.set(key, snapshotFormValues(form));
  dirtyForms.delete(key);
  dirtyValues.delete(key);
}

export function discardSettingsDrafts() {
  dirtyForms.clear();
  dirtyValues.clear();
}

export function SettingsDraftGuard({ children, resetDraftKey }: { children: ReactNode; resetDraftKey: string | null }) {
  const router = useRouter();
  const pathname = usePathname();
  // Leaving Settings by any route ends its drafts (#206). Without this, one left by a redirect would ask at a later Back on another
  // page. While a Settings form is still in the document (a remount), the drafts stay: the effect below puts them back.
  useEffect(() => () => {
    if (!document.querySelector("form[data-draft-key]")) discardSettingsDrafts();
  }, []);

  useEffect(() => {
    if (!resetDraftKey) return;
    for (const formKey of draftKeysEndedBy(resetDraftKey.split("|")[0])) {
      const form = findForm(formKey);
      form?.reset();
      dirtyForms.delete(formKey);
      dirtyValues.delete(formKey);
      if (form) {
        baselineForms.set(formKey, form);
        baselineValues.set(formKey, snapshotFormValues(form));
      }
    }
  }, [resetDraftKey]);

  // A form element that is new (first render, or remounted after a save) becomes the baseline. A draft kept from
  // before the remount is restored on top of it, so the form is dirty again.
  useEffect(() => {
    for (const form of Array.from(document.querySelectorAll<HTMLFormElement>("form[data-draft-key]"))) {
      const key = form.dataset.draftKey;
      if (!key || baselineForms.get(key) === form) continue;
      // The first capture is the server-rendered form. Its baseline is the server values, so an edit typed before React
      // hydrated is a draft from the start (#154). Later captures (a form remounted after a save) keep the current values.
      const firstCapture = !baselineForms.has(key);
      baselineForms.set(key, form);
      baselineValues.set(key, firstCapture ? snapshotFormValues(form, "server") : snapshotFormValues(form));
      if (firstCapture) markSettingsDraft(form);
      // A first capture already shows the owner's values, so nothing is restored into it.
      const draft = firstCapture ? undefined : dirtyValues.get(key);
      if (draft) {
        restoreForm(form, draft);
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
      // The hash changes in place. A router.replace to the same route would be a soft navigation, and the intercepting
      // @modal route (the Settings dialog) would open over the page (#164).
      window.history.replaceState(window.history.state, "", `${window.location.pathname}${window.location.search}${anchor.hash}`);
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
      if (!confirmDiscard()) return;
      clearDrafts();
      const url = new URL(link.href);
      router.push(`${url.pathname}${url.search}${url.hash}`, { scroll: false });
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
    document.addEventListener("input", markDirty, true);
    document.addEventListener("change", markDirty, true);
    window.addEventListener("beforeunload", guardUnload);
    return () => {
      document.removeEventListener("click", guardNavigation, true);
      document.removeEventListener("input", markDirty, true);
      document.removeEventListener("change", markDirty, true);
      window.removeEventListener("beforeunload", guardUnload);
    };
  }, [pathname, router]);

  return <>{children}</>;
}
