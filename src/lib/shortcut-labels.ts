/** The Undo and Redo keys as this computer names them. The board accepts both sets everywhere. */
export type ShortcutLabels = { undo: string; redo: string };

const MAC: ShortcutLabels = { undo: "Cmd+Z", redo: "Cmd+Shift+Z" };
const OTHER: ShortcutLabels = { undo: "Ctrl+Z", redo: "Ctrl+Y" };

export function shortcutLabelsFor(platform: string): ShortcutLabels {
  return /^mac/i.test(platform) ? MAC : OTHER;
}

export function getShortcutLabels() {
  return shortcutLabelsFor(navigator.platform);
}

/** The page is prerendered, before the computer is known. */
export function getShortcutLabelsServer() {
  return OTHER;
}

/** The platform never changes while the desk is open. */
export function subscribeShortcutLabels() {
  return () => {};
}
