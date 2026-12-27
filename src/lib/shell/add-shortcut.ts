export type AddShortcutKeyEvent = {
  key: string;
  code: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  repeat: boolean;
};

export type AddShortcutContext = {
  // A native modal dialog (a drawer or a form sheet) owns the keyboard.
  dialogOpen: boolean;
  // Focus is in an input, textarea, select or contenteditable element.
  editableTarget: boolean;
};

// Alt+N opens Add transaction (#173). Only Alt is held; the physical N key is accepted too, since macOS Option+N reports a
// dead key as its key value. A held key does not repeat the navigation.
export function isAddTransactionShortcut(event: AddShortcutKeyEvent, context: AddShortcutContext): boolean {
  if (context.dialogOpen || context.editableTarget) return false;
  if (event.repeat) return false;
  if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return false;
  return event.key.toLowerCase() === "n" || event.code === "KeyN";
}
