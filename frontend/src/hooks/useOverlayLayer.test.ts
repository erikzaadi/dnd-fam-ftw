import { describe, it, expect, vi, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useOverlayLayer } from './useOverlayLayer';
import { isAnyLayerOpen, isDialogOpen, resetLayersForTests } from '../lib/layers';
import { isShortcutKey } from '../lib/keyboard';

const press = (key: string): KeyboardEvent => {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  act(() => {
    window.dispatchEvent(event);
  });
  return event;
};

afterEach(() => {
  resetLayersForTests();
});

describe('useOverlayLayer', () => {
  it('closes only the top overlay on Esc', () => {
    const closeLower = vi.fn();
    const closeUpper = vi.fn();
    renderHook(() => useOverlayLayer(closeLower));
    renderHook(() => useOverlayLayer(closeUpper));

    const event = press('Escape');

    expect(closeUpper).toHaveBeenCalledTimes(1);
    expect(closeLower).not.toHaveBeenCalled();
    expect(event.defaultPrevented).toBe(true);
  });

  it('lets the next overlay take Esc once the top one is gone', () => {
    const closeLower = vi.fn();
    renderHook(() => useOverlayLayer(closeLower));
    const upper = renderHook(() => useOverlayLayer(vi.fn()));
    upper.unmount();

    press('Escape');

    expect(closeLower).toHaveBeenCalledTimes(1);
  });

  it('ignores a key another overlay already handled', () => {
    const close = vi.fn();
    renderHook(() => useOverlayLayer(close));
    const event = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true });
    event.preventDefault();
    act(() => {
      window.dispatchEvent(event);
    });
    expect(close).not.toHaveBeenCalled();
  });

  it('passes other keys to onKey only for the top overlay', () => {
    const lowerKey = vi.fn();
    const upperKey = vi.fn();
    renderHook(() => useOverlayLayer(vi.fn(), { onKey: lowerKey }));
    renderHook(() => useOverlayLayer(vi.fn(), { onKey: upperKey }));

    press('Enter');

    expect(upperKey).toHaveBeenCalledTimes(1);
    expect(lowerKey).not.toHaveBeenCalled();
  });

  it('registers nothing while inactive', () => {
    const close = vi.fn();
    renderHook(() => useOverlayLayer(close, { active: false }));
    expect(isAnyLayerOpen()).toBe(false);
    press('Escape');
    expect(close).not.toHaveBeenCalled();
  });

  it('pauses page shortcuts while a dialog is open, but not behind a view', () => {
    const dialog = renderHook(() => useOverlayLayer(vi.fn()));
    expect(isDialogOpen()).toBe(true);
    expect(isShortcutKey(new KeyboardEvent('keydown', { key: 'c' }))).toBe(false);
    dialog.unmount();

    renderHook(() => useOverlayLayer(vi.fn(), { kind: 'view' }));
    expect(isShortcutKey(new KeyboardEvent('keydown', { key: 'f' }))).toBe(true);
    expect(isShortcutKey(new KeyboardEvent('keydown', { key: 'Escape' }))).toBe(false);
  });
});
