// Pure state for the Estimated net worth notes box (#106, design-system.md). The component feeds it DOM events.
// Desktop hover opens the box while the pointer is over the button or the box; a click pins it or toggles it.
// A close made while the pointer is still over the wrapper (click, Escape, outside click) suppresses hover-opening
// until the pointer leaves, so the box does not reopen under the pointer.

export type NotesState = {
  open: boolean;
  pinned: boolean;
  hovering: boolean;
  dismissed: boolean;
};

export type NotesEvent =
  | { type: "pointerEnter" }
  | { type: "pointerLeave" }
  | { type: "buttonClick" }
  | { type: "escape" }
  | { type: "outsideClick" };

export const CLOSED_NOTES: NotesState = { open: false, pinned: false, hovering: false, dismissed: false };

export function reduceNotes(state: NotesState, event: NotesEvent): NotesState {
  switch (event.type) {
    case "pointerEnter":
      return { ...state, hovering: true, open: state.open || !state.dismissed };
    case "pointerLeave":
      return { ...state, hovering: false, dismissed: false, open: state.pinned ? state.open : false };
    case "buttonClick":
      if (state.pinned) return { ...state, pinned: false, open: false, dismissed: state.hovering };
      return { ...state, pinned: true, open: true };
    case "escape":
    case "outsideClick":
      if (!state.open) return state;
      return { ...state, pinned: false, open: false, dismissed: state.hovering };
  }
}
