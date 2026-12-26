import { describe, expect, it } from 'vitest';
import type { Character, Choice, EncounterState } from '../types.js';
import { nextFamilyHero, pickAiHeroIdea } from './aiHeroIdeas.js';

const hero = (id: string, name: string, overrides: Partial<Character> = {}): Character => ({
  id,
  name,
  class: 'Adventurer',
  species: 'Human',
  quirk: 'Hums',
  hp: 10,
  max_hp: 10,
  status: 'active',
  stats: { might: 2, magic: 2, mischief: 2 },
  inventory: [],
  ...overrides,
});

let nextId = 1;
const idea = (label: string, overrides: Partial<Choice> = {}): Choice => ({
  id: nextId++,
  label,
  difficulty: 'normal',
  stat: 'might',
  ...overrides,
});

const goblinFight = (status: 'active' | 'defeated' = 'active'): EncounterState => ({
  status: 'active',
  enemies: [{ id: 'goblin', name: 'Grub the Goblin', status }],
} as unknown as EncounterState);

describe('nextFamilyHero', () => {
  it('skips downed heroes and AI heroes, in party order', () => {
    const party = [
      hero('a', 'Ana'),
      hero('ai', 'Bolt', { playedBy: 'ai', aiRole: 'helper' }),
      hero('b', 'Ben', { status: 'downed', hp: 0 }),
      hero('c', 'Cy'),
    ];
    expect(nextFamilyHero(party, 'ai')?.id).toBe('c');
    expect(nextFamilyHero(party, 'c')?.id).toBe('a');
  });

  it('finds nobody when every family hero is down', () => {
    const party = [hero('ai', 'Bolt', { playedBy: 'ai' }), hero('a', 'Ana', { status: 'downed', hp: 0 })];
    expect(nextFamilyHero(party, 'ai')).toBeUndefined();
  });
});

describe('pickAiHeroIdea', () => {
  it('healer heals the hurt ally by name before any other heal or aid', () => {
    const medic = hero('ai', 'Mira', { playedBy: 'ai', aiRole: 'healer' });
    const party = [hero('pip', 'Pip', { hp: 2 }), hero('zed', 'Zed'), medic];
    const ideas = [
      idea('Protect Zed with a shield'),
      idea('Brew a healing potion for later'),
      idea('Heal Pip with a soothing song', { stat: 'magic' }),
    ];
    expect(pickAiHeroIdea(ideas, medic, { party })?.label).toBe('Heal Pip with a soothing song');
  });

  it('healer falls back to any heal, then to aid, when nobody is named', () => {
    const medic = hero('ai', 'Mira', { playedBy: 'ai', aiRole: 'healer' });
    const hurt = [hero('pip', 'Pip', { status: 'downed', hp: 0 }), medic];
    expect(pickAiHeroIdea([idea('Kick the door'), idea('Brew a healing potion')], medic, { party: hurt })?.label).toBe('Brew a healing potion');
    const healthy = [hero('pip', 'Pip'), medic];
    expect(pickAiHeroIdea([idea('Kick the door'), idea('Brew a healing potion'), idea('Bless the party')], medic, { party: healthy })?.label).toBe('Bless the party');
  });

  it('healer passes over a thing to restore for a real heal or aid', () => {
    const medic = hero('ai', 'Mira', { playedBy: 'ai', aiRole: 'healer' });
    const party = [hero('pip', 'Pip', { hp: 2 }), medic];
    const bell = idea('Restore the bell');
    expect(pickAiHeroIdea([bell, idea('Heal Pip')], medic, { party })?.label).toBe('Heal Pip');
    expect(pickAiHeroIdea([bell, idea('Shield Pip from the rubble')], medic, { party })?.label).toBe('Shield Pip from the rubble');
  });

  it('a hero with no role plays as a helper: a combo with the next family hero first', () => {
    const buddy = hero('ai', 'Bolt', { playedBy: 'ai' });
    const party = [hero('ana', 'Ana'), buddy, hero('cy', 'Cy')];
    const ideas = [
      idea('Help Ana up the wall', { flavor: 'combo', helperCharacterName: 'Ana' }),
      idea('Lift Cy onto the ledge', { flavor: 'combo', helperCharacterName: 'Cy' }),
    ];
    expect(pickAiHeroIdea(ideas, buddy, { party })?.label).toBe('Lift Cy onto the ledge');
  });

  it('tank attacks a named enemy in a fight, and plays its top stat otherwise', () => {
    const guard = hero('ai', 'Rok', { playedBy: 'ai', aiRole: 'tank', stats: { might: 1, magic: 1, mischief: 5 } });
    const party = [hero('ana', 'Ana'), guard];
    const ideas = [
      idea('Sneak around the barrels', { stat: 'mischief' }),
      idea('Charge at Grub with a roar'),
      idea('Swing at the air'),
    ];
    expect(pickAiHeroIdea(ideas, guard, { party, encounterState: goblinFight() })?.label).toBe('Charge at Grub with a roar');
    expect(pickAiHeroIdea(ideas, guard, { party })?.label).toBe('Sneak around the barrels');
  });

  it('never picks a riddle answer or an idea without an id', () => {
    const medic = hero('ai', 'Mira', { playedBy: 'ai', aiRole: 'healer' });
    const party = [hero('pip', 'Pip', { hp: 1 }), medic];
    const ideas = [
      idea('Heal Pip: the answer is a candle', { riddleAnswer: 'a candle' }),
      { label: 'Heal Pip quickly', difficulty: 'normal', stat: 'magic' } as Choice,
      idea('Look around the room'),
    ];
    expect(pickAiHeroIdea(ideas, medic, { party })?.label).toBe('Look around the room');
    expect(pickAiHeroIdea([ideas[0], ideas[1]], medic, { party })).toBeUndefined();
  });
});
