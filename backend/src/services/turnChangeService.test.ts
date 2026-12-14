import { describe, expect, it } from 'vitest';
import type { Character, CharacterBuff } from '../types.js';
import { computeBuffChanges } from './turnChangeService.js';

const inspired = (overrides: Partial<CharacterBuff> = {}): CharacterBuff => ({
  id: 'buff-1', name: 'Inspired', description: '+1 to every roll', kind: 'buff', statBonuses: { might: 1 }, remainingTurns: 3, ...overrides,
});

const hero = (id: string, name: string, buffs: CharacterBuff[] = []): Character => ({
  id, name, class: 'Rogue', species: 'Halfling', quirk: '', hp: 10, max_hp: 10, status: 'active',
  stats: { might: 1, magic: 1, mischief: 3 }, inventory: [], buffs,
});

describe('computeBuffChanges', () => {
  it('reports nothing for a buff that only waited through another hero\'s turn', () => {
    const before = [hero('a', 'Pip'), hero('b', 'Zara', [inspired()])];
    const after = [hero('a', 'Pip'), hero('b', 'Zara', [inspired()])];
    expect(computeBuffChanges(before, after, 'a')).toEqual([]);
  });

  it('reports nothing when the holder\'s buff ticks down on their own turn', () => {
    const before = [hero('b', 'Zara', [inspired()])];
    const after = [hero('b', 'Zara', [inspired({ remainingTurns: 2 })])];
    expect(computeBuffChanges(before, after, 'b')).toEqual([]);
  });

  it('reports a refresh on the holder\'s own turn as added', () => {
    const before = [hero('b', 'Zara', [inspired()])];
    const after = [hero('b', 'Zara', [inspired()])];
    expect(computeBuffChanges(before, after, 'b')).toEqual([
      { characterName: 'Zara', buffName: 'Inspired', kind: 'buff', type: 'added' },
    ]);
  });

  it('reports a re-grant on another hero\'s turn as added', () => {
    const longer = [hero('a', 'Pip'), hero('b', 'Zara', [inspired({ remainingTurns: 1 })])];
    const regranted = [hero('a', 'Pip'), hero('b', 'Zara', [inspired({ remainingTurns: 3 })])];
    expect(computeBuffChanges(longer, regranted, 'a')).toEqual([
      { characterName: 'Zara', buffName: 'Inspired', kind: 'buff', type: 'added' },
    ]);

    const sameLength = [hero('a', 'Pip'), hero('b', 'Zara', [inspired({ givenByCharacterId: 'c' })])];
    const givenByPip = [hero('a', 'Pip'), hero('b', 'Zara', [inspired({ givenByCharacterId: 'a' })])];
    expect(computeBuffChanges(sameLength, givenByPip, 'a')).toEqual([
      { characterName: 'Zara', buffName: 'Inspired', kind: 'buff', type: 'added' },
    ]);
  });

  it('still reports new and expired buffs', () => {
    const before = [hero('a', 'Pip', [inspired({ id: 'old', name: 'Shielded', remainingTurns: 1 })])];
    const after = [hero('a', 'Pip', [inspired({ id: 'new' })])];
    expect(computeBuffChanges(before, after, 'a')).toEqual([
      { characterName: 'Pip', buffName: 'Inspired', kind: 'buff', type: 'added' },
      { characterName: 'Pip', buffName: 'Shielded', kind: 'buff', type: 'removed' },
    ]);
  });
});
