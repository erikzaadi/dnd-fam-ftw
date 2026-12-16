import { describe, expect, it } from 'vitest';
import { wizardKeyAction } from './wizardKeys';

const press = (key: string, target: EventTarget | null = document.body, mods: Partial<{ shiftKey: boolean; ctrlKey: boolean; metaKey: boolean; altKey: boolean }> = {}) => ({
  key,
  target,
  shiftKey: false,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  ...mods,
});

describe('wizardKeyAction', () => {
  it('goes Next on Enter from the page', () => {
    expect(wizardKeyAction(press('Enter'), false)).toEqual({ type: 'next' });
  });

  it('leaves Enter to text boxes, buttons and links', () => {
    expect(wizardKeyAction(press('Enter', document.createElement('textarea')), false)).toBeNull();
    expect(wizardKeyAction(press('Enter', document.createElement('input')), false)).toBeNull();
    expect(wizardKeyAction(press('Enter', document.createElement('button')), false)).toBeNull();
  });

  it('goes Next on Ctrl or Cmd+Enter, even from a text box', () => {
    const box = document.createElement('textarea');
    expect(wizardKeyAction(press('Enter', box, { ctrlKey: true }), false)).toEqual({ type: 'next' });
    expect(wizardKeyAction(press('Enter', box, { metaKey: true }), false)).toEqual({ type: 'next' });
  });

  it('ignores Shift+Enter and Alt+Enter', () => {
    expect(wizardKeyAction(press('Enter', document.body, { shiftKey: true }), false)).toBeNull();
    expect(wizardKeyAction(press('Enter', document.body, { altKey: true }), false)).toBeNull();
  });

  it('picks a flow with 1 and 2 on the first screen only', () => {
    expect(wizardKeyAction(press('1'), true)).toEqual({ type: 'flow', flow: 'apprentice' });
    expect(wizardKeyAction(press('2'), true)).toEqual({ type: 'flow', flow: 'advanced' });
    expect(wizardKeyAction(press('1'), false)).toBeNull();
    expect(wizardKeyAction(press('2', document.createElement('input')), true)).toBeNull();
    expect(wizardKeyAction(press('1', document.body, { ctrlKey: true }), true)).toBeNull();
  });
});
