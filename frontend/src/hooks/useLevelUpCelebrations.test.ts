import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { Character } from '../types';
import { useLevelUpCelebrations } from './useLevelUpCelebrations';

const hero = (id: string, level: number): Character => ({
  id,
  name: id,
  class: 'Rogue',
  species: 'Halfling',
  quirk: 'Hums',
  hp: 10,
  max_hp: 10,
  status: 'active',
  stats: { might: 1, magic: 1, mischief: 3 },
  inventory: [],
  level,
});

type Props = { sessionId: string; party: Character[]; format?: string };

const setup = (initial: Props) => renderHook(
  ({ sessionId, party, format }: Props) => useLevelUpCelebrations(sessionId, party, format),
  { initialProps: initial },
);

describe('useLevelUpCelebrations', () => {
  it('never replays levels the adventure already had when it loads', () => {
    const { result } = setup({ sessionId: 's1', party: [hero('Pip', 7), hero('Zara', 10)], format: 'long_lived' });
    expect(result.current.current).toBeNull();
  });

  it('plays a level-up once, even when the same party arrives again', () => {
    const { result, rerender } = setup({ sessionId: 's1', party: [hero('Pip', 3)], format: 'long_lived' });
    rerender({ sessionId: 's1', party: [hero('Pip', 4)], format: 'long_lived' });
    expect(result.current.current).toMatchObject({ name: 'Pip', level: 4 });

    act(() => result.current.dismiss());
    rerender({ sessionId: 's1', party: [hero('Pip', 4)], format: 'long_lived' });
    expect(result.current.current).toBeNull();
  });

  it('queues several level-ups at once and shows them one after another', () => {
    const { result, rerender } = setup({ sessionId: 's1', party: [hero('Pip', 3), hero('Zara', 9)], format: 'long_lived' });
    rerender({ sessionId: 's1', party: [hero('Pip', 4), hero('Zara', 10)], format: 'long_lived' });

    expect(result.current.current).toMatchObject({ name: 'Pip', level: 4 });
    expect(result.current.remaining).toBe(1);
    act(() => result.current.dismiss());
    expect(result.current.current).toMatchObject({ name: 'Zara', level: 10, maxLevel: true });
    expect(result.current.remaining).toBe(0);
    act(() => result.current.dismiss());
    expect(result.current.current).toBeNull();
  });

  it('shows nothing in one-evening adventures or after switching adventures', () => {
    const { result, rerender } = setup({ sessionId: 's1', party: [hero('Pip', 3)], format: 'one_evening' });
    rerender({ sessionId: 's1', party: [hero('Pip', 4)], format: 'one_evening' });
    expect(result.current.current).toBeNull();

    rerender({ sessionId: 's2', party: [hero('Pip', 8)], format: 'long_lived' });
    expect(result.current.current).toBeNull();
  });
});
