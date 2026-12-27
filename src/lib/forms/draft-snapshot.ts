// Snapshots of a form's named controls for the draft guards (#154). "current" reads what the owner sees now; "server"
// reads the values the server rendered (the controls' defaults). A form whose current values differ from its server
// values was edited, including by typing before React hydrated and attached its change handlers.
import { draftsMatch, type DraftValue } from "@/lib/forms/draft-rules";

export type SnapshotSource = "current" | "server";

export type FormValueControl = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

export function isFormValueControl(element: Element): element is FormValueControl {
  return element instanceof HTMLInputElement || element instanceof HTMLSelectElement || element instanceof HTMLTextAreaElement;
}

function selectedValue(select: HTMLSelectElement, source: SnapshotSource): string {
  if (source === "current") return select.value;
  const chosen = Array.from(select.options).find((option) => option.defaultSelected);
  // React marks the default option only in server HTML. A controlled select mounted in the browser has no mark, so there is
  // no server value to compare with: it counts as unchanged, and the change handlers record its edits.
  return chosen ? chosen.value : select.value;
}

export function snapshotFormValues(form: HTMLFormElement, source: SnapshotSource = "current"): DraftValue[] {
  const indexes = new Map<string, number>();
  const snapshot: DraftValue[] = [];
  for (const control of Array.from(form.elements)) {
    // Hidden inputs are excluded because no guarded form has an owner-editable hidden field: the app sets them, so they are
    // never drafts. Edits after hydration are covered by the existing change-handler path (draftDirtyRef and the
    // data-draft-dirty marks), not by this comparison, which only sees a value that differs from the server render.
    if (!isFormValueControl(control) || !control.name || (control instanceof HTMLInputElement && control.type === "hidden")) continue;
    const index = indexes.get(control.name) ?? 0;
    indexes.set(control.name, index + 1);
    let value: string | string[];
    if (control instanceof HTMLSelectElement && control.multiple) {
      value = Array.from(control.options)
        .filter((option) => (source === "current" ? option.selected : option.defaultSelected))
        .map((option) => option.value);
    } else if (control instanceof HTMLSelectElement) {
      value = selectedValue(control, source);
    } else {
      value = source === "current" ? control.value : control.defaultValue;
    }
    const checkable = control instanceof HTMLInputElement && ["checkbox", "radio"].includes(control.type) ? control : null;
    snapshot.push({
      name: control.name,
      index,
      value,
      ...(checkable ? { checked: source === "current" ? checkable.checked : checkable.defaultChecked } : {}),
    });
  }
  return snapshot;
}

// True when the owner has changed a control since the server rendered the form.
export function formDiffersFromServerValues(form: HTMLFormElement): boolean {
  return !draftsMatch(snapshotFormValues(form, "current"), snapshotFormValues(form, "server"));
}

// Keys of the guarded forms in the document that differ from their server-rendered values. A form without a draft key
// contributes "", which names no form in the discard prompt. Used at sign-out submit time, so the prompt does not depend
// on which guard listeners have attached (#154).
export function dirtyDraftKeys(exclude?: HTMLFormElement): string[] {
  const keys: string[] = [];
  for (const form of Array.from(document.querySelectorAll<HTMLFormElement>("form[data-draft-guard='true'], form[data-draft-key]"))) {
    if (form === exclude || form.closest("[data-draft-ignore='true']") || !formDiffersFromServerValues(form)) continue;
    keys.push(form.dataset.draftKey ?? "");
  }
  return keys;
}
