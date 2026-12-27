import { describe, expect, it } from 'vitest';
import type { Character, SessionState } from '../types.js';
import { inferFreeActionBonuses } from './freeActionInferenceService.js';

describe('why a character edge was given', () => {
  const hero = { id: 'm', name: 'Mia', class: 'Knight', species: 'Gnome', quirk: 'collects buttons', history: 'Once tamed a griffin', status: 'active', inventory: [] } as unknown as Character;
  const reasonFor = (action: string) => inferFreeActionBonuses(action, hero, { party: [hero] } as unknown as SessionState).characterEdge?.reason;

  it.each([
    ['Summon a sprite to help with the lock', 'a social move, "help"'],
    ['Heal the party', 'a social move, "heal"'],
    ['Give a knight\'s salute', 'uses the hero\'s class'],
    ['Squeeze through the gnome door', 'uses the hero\'s species'],
    ['Roll buttons down the stairs', 'uses the hero\'s quirk'],
    ['Whistle for a griffin', 'uses the hero\'s history'],
    ['Sneak past the desk', 'a signature move, "sneak"'],
    ['Climb the wall', undefined],
  ])('%s', (action, reason) => {
    expect(reasonFor(action)).toBe(reason);
  });
});
