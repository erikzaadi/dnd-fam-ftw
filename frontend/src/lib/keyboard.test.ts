import { describe, it, expect } from 'vitest';
import { hasCommandModifier, isShortcutKey, isTypingTarget, shortcutKey } from './keyboard';

const press = (init: KeyboardEventInit, target: EventTarget = document.body): KeyboardEvent => {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
};

describe('isTypingTarget', () => {
  it('is true for inputs, text areas and selects', () => {
    for (const tag of ['input', 'textarea', 'select']) {
      expect(isTypingTarget(document.createElement(tag))).toBe(true);
    }
  });

  it('is true inside a contenteditable element', () => {
    const editor = document.createElement('div');
    editor.setAttribute('contenteditable', 'true');
    const child = document.createElement('span');
    editor.appendChild(child);
    expect(isTypingTarget(editor)).toBe(true);
    expect(isTypingTarget(child)).toBe(true);
  });

  it('is false for buttons, the body and non-elements', () => {
    expect(isTypingTarget(document.createElement('button'))).toBe(false);
    expect(isTypingTarget(document.body)).toBe(false);
    expect(isTypingTarget(null)).toBe(false);
    expect(isTypingTarget(window)).toBe(false);
  });
});

describe('hasCommandModifier', () => {
  it('is true for Ctrl, Cmd and Alt', () => {
    expect(hasCommandModifier({ ctrlKey: true, metaKey: false, altKey: false })).toBe(true);
    expect(hasCommandModifier({ ctrlKey: false, metaKey: true, altKey: false })).toBe(true);
    expect(hasCommandModifier({ ctrlKey: false, metaKey: false, altKey: true })).toBe(true);
  });

  it('is false for no modifier and for AltGr', () => {
    expect(hasCommandModifier({ ctrlKey: false, metaKey: false, altKey: false })).toBe(false);
    expect(hasCommandModifier({
      ctrlKey: true,
      metaKey: false,
      altKey: true,
      getModifierState: key => key === 'AltGraph',
    })).toBe(false);
  });
});

describe('isShortcutKey', () => {
  it('accepts a plain key on the page', () => {
    expect(isShortcutKey(press({ key: 'c' }))).toBe(true);
    expect(isShortcutKey(press({ key: '?', shiftKey: true }))).toBe(true);
  });

  it('rejects copy, paste and find', () => {
    expect(isShortcutKey(press({ key: 'c', metaKey: true }))).toBe(false);
    expect(isShortcutKey(press({ key: 'v', ctrlKey: true }))).toBe(false);
    expect(isShortcutKey(press({ key: 'f', ctrlKey: true }))).toBe(false);
  });

  it('rejects keys typed into a field', () => {
    const input = document.createElement('input');
    document.body.appendChild(input);
    expect(isShortcutKey(press({ key: 'h' }, input))).toBe(false);
    input.remove();
  });

  it('rejects keys another handler already took', () => {
    const event = new KeyboardEvent('keydown', { key: 'e', cancelable: true });
    event.preventDefault();
    expect(isShortcutKey(event)).toBe(false);
  });
});

describe('shortcutKey', () => {
  it('lower-cases letters and keeps named keys', () => {
    expect(shortcutKey({ key: 'C' })).toBe('c');
    expect(shortcutKey({ key: '?' })).toBe('?');
    expect(shortcutKey({ key: 'Escape' })).toBe('Escape');
    expect(shortcutKey({ key: 'ArrowLeft' })).toBe('ArrowLeft');
  });
});
