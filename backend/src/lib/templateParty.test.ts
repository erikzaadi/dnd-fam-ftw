import { describe, expect, it } from 'vitest';
import type { Character } from '../types.js';
import { MAX_TEMPLATE_PARTY, partyFromHeroes, readTemplateParty } from './templateParty.js';

const hero = (name: string) => ({ name, class: 'Rogue', species: 'Halfling', quirk: 'Hums', stats: { might: 2, magic: 1, mischief: 4 } });

describe('readTemplateParty', () => {
  it('keeps valid heroes in order and drops impossible ones', () => {
    const party = readTemplateParty([
      hero('Pip'),
      { ...hero('Too strong'), stats: { might: 9, magic: 1, mischief: 1 } },
      { ...hero(''), name: '   ' },
      'not a hero',
      hero('Zara'),
    ]);
    expect(party.map(member => member.name)).toEqual(['Pip', 'Zara']);
  });

  it('reads nothing from a value that is not a list, and stops at the limit', () => {
    expect(readTemplateParty(null)).toEqual([]);
    expect(readTemplateParty({ name: 'Pip' })).toEqual([]);
    const many = Array.from({ length: MAX_TEMPLATE_PARTY + 2 }, (_, index) => hero(`Hero ${index}`));
    expect(readTemplateParty(many)).toHaveLength(MAX_TEMPLATE_PARTY);
  });
});

describe('readTemplateParty: who plays each hero (#376)', () => {
  it('loads heroes saved before AI heroes as family heroes', () => {
    expect(readTemplateParty([hero('Pip'), hero('Zara')])).toEqual([hero('Pip'), hero('Zara')]);
  });

  it('keeps an AI hero with its role, gives one with no role the helper role, and drops a family hero\'s role', () => {
    expect(readTemplateParty([
      hero('Pip'),
      { ...hero('Tamsin'), playedBy: 'ai', aiRole: 'healer' },
      { ...hero('Brick'), playedBy: 'ai' },
      { ...hero('Zara'), playedBy: 'family', aiRole: 'tank' },
    ])).toEqual([
      hero('Pip'),
      { ...hero('Tamsin'), playedBy: 'ai', aiRole: 'healer' },
      { ...hero('Brick'), playedBy: 'ai', aiRole: 'helper' },
      hero('Zara'),
    ]);
  });

  it('keeps a hero with an unknown player or role, as a family hero or with the helper role', () => {
    expect(readTemplateParty([hero('Pip'), { ...hero('Odd'), playedBy: 'robot' }, { ...hero('Brick'), playedBy: 'ai', aiRole: 'wizard' }])).toEqual([
      hero('Pip'),
      hero('Odd'),
      { ...hero('Brick'), playedBy: 'ai', aiRole: 'helper' },
    ]);
  });

  it('loads a party with no family hero with every hero played by the family', () => {
    expect(readTemplateParty([{ ...hero('Tamsin'), playedBy: 'ai', aiRole: 'healer' }])).toEqual([hero('Tamsin')]);
  });
});

describe('partyFromHeroes', () => {
  it('copies who the heroes are, never their progress or belongings', () => {
    const veteran: Character = {
      id: 'char-pip',
      ...hero('Pip'),
      hp: 3,
      max_hp: 30,
      status: 'downed',
      level: 7,
      xp: 900,
      traits: [{ name: 'Lucky', description: 'Rerolls once' }],
      inventory: [{ id: 'i1', name: 'Rope', description: 'Long' }],
      gender: 'they',
      history: 'Stole a bell once.',
      avatarUrl: '/images/pip.png',
      stats: { might: 2, magic: 7, mischief: 4 },
    };
    expect(partyFromHeroes([veteran])).toEqual([{
      name: 'Pip',
      class: 'Rogue',
      species: 'Halfling',
      quirk: 'Hums',
      stats: { might: 2, magic: 5, mischief: 4 },
      gender: 'they',
      history: 'Stole a bell once.',
      avatarUrl: '/images/pip.png',
    }]);
  });

  it('copies who plays each hero and an AI hero\'s role', () => {
    const family: Character = { id: 'char-pip', ...hero('Pip'), hp: 10, max_hp: 10, status: 'active', inventory: [] };
    const healer: Character = { id: 'char-tamsin', ...hero('Tamsin'), hp: 9, max_hp: 9, status: 'active', inventory: [], playedBy: 'ai', aiRole: 'healer' };
    expect(partyFromHeroes([family, healer])).toEqual([hero('Pip'), { ...hero('Tamsin'), playedBy: 'ai', aiRole: 'healer' }]);
  });
});
