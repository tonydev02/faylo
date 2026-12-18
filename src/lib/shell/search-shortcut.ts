export type SearchShortcutKeyEvent = {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
};

export type SearchShortcutContext = {
  isMac: boolean;
  dialogOpen: boolean;
};

// Cmd+K on macOS, Ctrl+K elsewhere. The other modifier is left alone: Ctrl+K is a native
// text-field command on macOS. Nothing fires while a modal dialog owns the keyboard.
export function isSearchShortcut(event: SearchShortcutKeyEvent, context: SearchShortcutContext): boolean {
  if (context.dialogOpen) return false;
  if (event.altKey || event.shiftKey) return false;
  if (event.key.toLowerCase() !== "k") return false;
  return context.isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
}
