import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { audioManager } from '../audio/audioManager';
import type { Session, TurnResult } from '../types';
import { findMoment, playMomentSfx, playRollSfx } from './sessionAudio';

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

const fight = (status: string) => ({ id: 'fight-1', status, enemies: [], areas: [] });
const turn = (fields: Partial<TurnResult> = {}) => ({ id: 2, narration: '', choices: [], ...fields }) as TurnResult;
const hp = (change: number, newHp: number) => ({ characterId: 'c', characterName: 'Grom', change, newHp, maxHp: 10 });
const session = (fields: object = {}) => ({ id: 's', party: [], ...fields }) as unknown as Session;

describe('findMoment', () => {
  it('hears a fight start on its first turn only', () => {
    const active = session({ encounterState: fight('active') });
    const now = turn({ encounterId: 'fight-1' });
    expect(findMoment(active, now, [turn({ id: 1 })])).toBe('fight-start');
    expect(findMoment(active, now, [now])).toBe('fight-start');
    expect(findMoment(active, now, [turn({ id: 1, encounterId: 'fight-1' })])).toBeNull();
  });

  it('hears a fight won, but not one that ended another way', () => {
    const now = turn({ encounterId: 'fight-1' });
    expect(findMoment(session({ encounterState: fight('defeated') }), now, [])).toBe('fight-won');
    expect(findMoment(session({ pastEncounters: [fight('defeated')] }), now, [])).toBe('fight-won');
    expect(findMoment(session({ encounterState: fight('fled') }), now, [])).toBeNull();
    // The next turn no longer belongs to the fight.
    expect(findMoment(session({ encounterState: fight('defeated') }), turn(), [])).toBeNull();
  });

  it('hears a hero go down and get back up, but not ordinary damage or healing', () => {
    expect(findMoment(session(), turn({ hpChanges: [hp(-4, 0)] }), [])).toBe('hero-down');
    expect(findMoment(session(), turn({ hpChanges: [hp(3, 3)] }), [])).toBe('hero-up');
    expect(findMoment(session(), turn({ hpChanges: [hp(-4, 2), hp(3, 8)] }), [])).toBeNull();
  });

  it('picks one per turn: fight won, hero down, hero up, fight start', () => {
    const now = turn({ encounterId: 'fight-1', hpChanges: [hp(3, 3), hp(-4, 0)] });
    expect(findMoment(session({ encounterState: fight('defeated') }), now, [])).toBe('fight-won');
    expect(findMoment(session({ encounterState: fight('active') }), now, [])).toBe('hero-down');
    expect(findMoment(session({ encounterState: fight('active') }), turn({ encounterId: 'fight-1', hpChanges: [hp(3, 3)] }), [])).toBe('hero-up');
  });
});

describe('findMoment for endings, rescues and items', () => {
  it.each([
    ['success', 'adventure-won'],
    ['setback', 'adventure-lost'],
    ['ended_early', null],
  ])('hears an ending with %s as %s', (resolution, moment) => {
    expect(findMoment(session({ adventure: { resolution } }), turn({ turnType: 'conclusion' }), [])).toBe(moment);
  });

  it('hears a lost adventure instead of the last hero going down', () => {
    expect(findMoment(session({ gameOver: true }), turn({ hpChanges: [hp(-4, 0)] }), [])).toBe('adventure-lost');
  });

  it.each(['intervention', 'sanctuary'] as const)('hears a rescue on an %s turn', turnType => {
    expect(findMoment(session(), turn({ turnType, hpChanges: [hp(3, 3)] }), [])).toBe('rescue');
  });

  it('hears a new item, but not one handed over, lost or updated', () => {
    const item = (characterName: string, type: 'added' | 'removed' | 'updated') => ({ characterName, itemName: 'Moon Key', type });
    expect(findMoment(session(), turn({ inventoryChanges: [item('Pip', 'added')] }), [])).toBe('item-found');
    expect(findMoment(session(), turn({ inventoryChanges: [item('Pip', 'added'), item('Grom', 'removed')] }), [])).toBeNull();
    expect(findMoment(session(), turn({ inventoryChanges: [item('Pip', 'updated')] }), [])).toBeNull();
    expect(findMoment(session(), turn({ inventoryChanges: [item('Pip', 'added')], hpChanges: [hp(-4, 0)] }), [])).toBe('hero-down');
  });
});

describe('playMomentSfx', () => {
  it('plays one moment after the sting of dice that roll in the same moment', () => {
    playMomentSfx(session(), turn({ hpChanges: [hp(-4, 0)] }), []);
    playRollSfx({ statUsed: 'might', roll: 5, success: false });
    vi.advanceTimersByTime(700);
    expect(sounds()).toEqual(['dice-roll', 'failed-roll', 'hero-down']);
  });
});
