import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { audioManager } from '../audio/audioManager';
import { playRollSfx } from './sessionAudio';

vi.mock('../audio/audioManager', () => ({ audioManager: { playSfx: vi.fn() } }));

const sounds = () => vi.mocked(audioManager.playSfx).mock.calls.map(([event]) => event);

beforeEach(() => {
  vi.useFakeTimers();
  vi.mocked(audioManager.playSfx).mockClear();
});

afterEach(() => {
  vi.runAllTimers();
  vi.useRealTimers();
});

describe('playRollSfx', () => {
  it.each([
    ['a natural 20', { roll: 20, success: true, difficultyTarget: 25 }, 'roll-20'],
    ['a success by 5 with bonuses', { roll: 12, success: true, statBonus: 3, buffBonus: 2, difficultyTarget: 12 }, 'success-roll'],
    ['a success by 4', { roll: 16, success: true, difficultyTarget: 12 }, 'success-small'],
    ['a success without a known target', { roll: 16, success: true }, 'success-small'],
    ['a failure', { roll: 5, success: false, difficultyTarget: 12 }, 'failed-roll'],
    ['a natural 1', { roll: 1, success: false, difficultyTarget: 12 }, 'natural-1'],
  ])('plays the dice, then the sting for %s', (_name, roll, sting) => {
    playRollSfx({ statUsed: 'might', ...roll });
    expect(sounds()).toEqual(['dice-roll']);
    vi.advanceTimersByTime(600);
    expect(sounds()).toEqual(['dice-roll', sting]);
  });
});
