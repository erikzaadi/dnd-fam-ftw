// Shared checks for page-level keyboard shortcuts (window keydown handlers).

interface ModifierState {
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  getModifierState?: (key: 'AltGraph') => boolean;
}

interface ShortcutKeyEvent extends ModifierState {
  key: string;
  target: EventTarget | null;
  defaultPrevented: boolean;
}

// True when the key goes to a text field: inputs, text areas, selects and contenteditable.
export const isTypingTarget = (target: EventTarget | null): boolean => {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
    return true;
  }
  return target.isContentEditable || target.closest('[contenteditable=""], [contenteditable="true"]') !== null;
};

// Ctrl, Cmd or Alt held: the press belongs to the browser or the OS (copy, paste, find...).
// AltGr (reported as Ctrl+Alt on Windows) types characters on many layouts, so it doesn't count.
export const hasCommandModifier = (e: ModifierState): boolean => {
  if (e.getModifierState?.('AltGraph')) {
    return false;
  }
  return e.ctrlKey || e.metaKey || e.altKey;
};

// A press meant for a page shortcut: no Ctrl/Cmd/Alt, not typed into a field, not already handled.
export const isShortcutKey = (e: ShortcutKeyEvent): boolean =>
  !hasCommandModifier(e) && !isTypingTarget(e.target) && !e.defaultPrevented;

// The key to compare against: letters in lower case, so Caps Lock doesn't break shortcuts.
export const shortcutKey = (e: { key: string }): string =>
  e.key.length === 1 ? e.key.toLowerCase() : e.key;
