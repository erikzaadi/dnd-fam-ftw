import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAiHeroCountdown } from './useAiHeroCountdown';

const setVisibility = (state: 'visible' | 'hidden') => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
  document.dispatchEvent(new Event('visibilitychange'));
};

const tick = (seconds = 1) => {
  for (let i = 0; i < seconds; i++) {
    act(() => {
      vi.advanceTimersByTime(1000);
    });
  }
};

type Props = { enabled: boolean; paused: boolean; resetKey: string };

const setup = (initial: Partial<Props> = {}, onExpire = vi.fn().mockResolvedValue(undefined)) => {
  const hook = renderHook((props: Props) => useAiHeroCountdown({ ...props, seconds: 3, onExpire }), {
    initialProps: { enabled: true, paused: false, resetKey: 'turn-1', ...initial },
  });
  return { hook, onExpire };
};

beforeEach(() => {
  vi.useFakeTimers();
  setVisibility('visible');
});

afterEach(() => {
  vi.useRealTimers();
  setVisibility('visible');
});

describe('useAiHeroCountdown', () => {
  it('counts down once a second and acts once at zero', () => {
    const { hook, onExpire } = setup();
    expect(hook.result.current).toBe(3);
    tick();
    expect(hook.result.current).toBe(2);
    tick(2);
    expect(hook.result.current).toBe(0);
    expect(onExpire).toHaveBeenCalledTimes(1);
    tick(3);
    expect(onExpire).toHaveBeenCalledTimes(1);
  });

  it('counts 10 seconds unless told otherwise', () => {
    const { result } = renderHook(() => useAiHeroCountdown({ enabled: true, paused: false, resetKey: 'turn-1', onExpire: vi.fn() }));
    expect(result.current).toBe(10);
  });

  it('returns null and never acts while disabled', () => {
    const { hook, onExpire } = setup({ enabled: false });
    expect(hook.result.current).toBeNull();
    tick(5);
    expect(onExpire).not.toHaveBeenCalled();
  });

  it('holds the count while paused and goes on when the pause ends', () => {
    const { hook, onExpire } = setup();
    tick();
    hook.rerender({ enabled: true, paused: true, resetKey: 'turn-1' });
    tick(5);
    expect(hook.result.current).toBe(2);
    expect(onExpire).not.toHaveBeenCalled();
    hook.rerender({ enabled: true, paused: false, resetKey: 'turn-1' });
    tick(2);
    expect(onExpire).toHaveBeenCalledTimes(1);
  });

  it('never moves on a hidden tab', () => {
    const { hook, onExpire } = setup();
    act(() => setVisibility('hidden'));
    tick(5);
    expect(hook.result.current).toBe(3);
    expect(onExpire).not.toHaveBeenCalled();
    act(() => setVisibility('visible'));
    tick(3);
    expect(onExpire).toHaveBeenCalledTimes(1);
  });

  it('waits as long as the server asks, then acts again', async () => {
    const onExpire = vi.fn().mockResolvedValueOnce(2).mockResolvedValue(undefined);
    const { hook } = setup({}, onExpire);
    tick(3);
    await act(async () => {});
    expect(hook.result.current).toBe(2);
    expect(onExpire).toHaveBeenCalledTimes(1);
    tick(2);
    await act(async () => {});
    expect(onExpire).toHaveBeenCalledTimes(2);
    tick(5);
    expect(onExpire).toHaveBeenCalledTimes(2);
  });

  it('does not act again when the family took over or the turn passed during the wait', async () => {
    const onExpire = vi.fn().mockResolvedValue(2);
    const { hook } = setup({}, onExpire);
    tick(3);
    await act(async () => {});
    hook.rerender({ enabled: false, paused: false, resetKey: 'turn-1' });
    tick(5);
    hook.rerender({ enabled: false, paused: false, resetKey: 'turn-2' });
    tick(5);
    expect(onExpire).toHaveBeenCalledTimes(1);
  });

  it('starts over on a new turn and acts again for it', () => {
    const { hook, onExpire } = setup();
    tick(3);
    expect(onExpire).toHaveBeenCalledTimes(1);
    hook.rerender({ enabled: true, paused: false, resetKey: 'turn-2' });
    expect(hook.result.current).toBe(3);
    tick(3);
    expect(onExpire).toHaveBeenCalledTimes(2);
  });
});
