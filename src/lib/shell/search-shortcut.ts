export type SearchShortcutKeyEvent = {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
};

// Ctrl+K on Windows/Linux and Command+K on macOS focus the header search.
export function isSearchShortcut(event: SearchShortcutKeyEvent): boolean {
  if (event.altKey || event.shiftKey) return false;
  if (!(event.ctrlKey || event.metaKey)) return false;
  return event.key.toLowerCase() === "k";
}
