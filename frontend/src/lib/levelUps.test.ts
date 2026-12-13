import { describe, expect, it } from 'vitest';
import type { Character } from '../types';
import { detectLevelUps, partyLevels } from './levelUps';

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
  avatarUrl: `/images/${id}.png`,
  level,
});

describe('detectLevelUps', () => {
  it('lists every hero who gained a level, in party order', () => {
    const before = partyLevels([hero('Pip', 3), hero('Zara', 3), hero('Bo', 2)]);
    const levelUps = detectLevelUps(before, [hero('Pip', 4), hero('Zara', 3), hero('Bo', 3)], 'long_lived');
    expect(levelUps.map(l => [l.name, l.level, l.maxLevel])).toEqual([['Pip', 4, false], ['Bo', 3, false]]);
  });

  it('marks level 10 for the bigger celebration', () => {
    const [levelUp] = detectLevelUps(partyLevels([hero('Pip', 9)]), [hero('Pip', 10)], 'long_lived');
    expect(levelUp).toMatchObject({ heroId: 'Pip', level: 10, maxLevel: true, avatarUrl: '/images/Pip.png' });
  });

  it('ignores new heroes, unchanged levels and one-evening adventures', () => {
    const before = partyLevels([hero('Pip', 3)]);
    expect(detectLevelUps(before, [hero('Pip', 3), hero('Newcomer', 5)], 'long_lived')).toEqual([]);
    expect(detectLevelUps(before, [hero('Pip', 4)], 'one_evening')).toEqual([]);
    expect(detectLevelUps(before, [hero('Pip', 4)], undefined)).toEqual([]);
  });
});
