// Shared checks for page-level keyboard shortcuts (window keydown handlers).
import { isAnyLayerOpen, isDialogOpen } from './layers';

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

// An open overlay owns this key: every key while a dialog is open, and Esc while any overlay is open
// (the top overlay closes itself; see useOverlayLayer).
export const isOverlayKey = (e: { key: string }): boolean =>
  isDialogOpen() || (e.key === 'Escape' && isAnyLayerOpen());

// A press meant for a page shortcut: no Ctrl/Cmd/Alt, not typed into a field, not already handled,
// and no overlay in front of the page.
export const isShortcutKey = (e: ShortcutKeyEvent): boolean =>
  !hasCommandModifier(e) && !isTypingTarget(e.target) && !e.defaultPrevented && !isOverlayKey(e);

// True for controls that act on Enter themselves (buttons, links, fields).
export const isInteractiveTarget = (target: EventTarget | null): boolean => {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  return isTypingTarget(target) || target.closest('button, a[href], [role="button"], [role="menuitem"], summary') !== null;
};

// The key to compare against: letters in lower case, so Caps Lock doesn't break shortcuts.
export const shortcutKey = (e: { key: string }): string =>
  e.key.length === 1 ? e.key.toLowerCase() : e.key;
