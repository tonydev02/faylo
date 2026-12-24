// Snapshots of a form's named controls for the draft guards (#154). "current" reads what the owner sees now; "server"
// reads the values the server rendered (the controls' defaults). A form whose current values differ from its server
// values was edited, including by typing before React hydrated and attached its change handlers.
import { draftsMatch, type DraftValue } from "@/components/settings/settings-draft-rules";

export type SnapshotSource = "current" | "server";

export type FormValueControl = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

export function isFormValueControl(element: Element): element is FormValueControl {
  return element instanceof HTMLInputElement || element instanceof HTMLSelectElement || element instanceof HTMLTextAreaElement;
}

function selectedValue(select: HTMLSelectElement, source: SnapshotSource): string {
  if (source === "current") return select.value;
  const chosen = Array.from(select.options).find((option) => option.defaultSelected) ?? select.options[0];
  return chosen?.value ?? "";
}

export function snapshotFormValues(form: HTMLFormElement, source: SnapshotSource = "current"): DraftValue[] {
  const indexes = new Map<string, number>();
  const snapshot: DraftValue[] = [];
  for (const control of Array.from(form.elements)) {
    // Hidden fields are set by the app, never typed by the owner, so they are not drafts (#154).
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
