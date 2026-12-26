import { describe, expect, it } from 'vitest';
import type { AIInput, Character, EncounterState, HeroTrait, HeroTraitEffect } from '../types.js';
import { choiceTraitsFor } from './choiceTraits.js';

const makeHero = (id: string, extra: Partial<Character> = {}): Character => ({
  id, name: id, class: 'Bard', species: 'Gnome', quirk: 'Hums', hp: 10, max_hp: 10, status: 'active',
  stats: { might: 1, magic: 2, mischief: 3 }, inventory: [], ...extra,
});
const trait = (name: string, effect?: HeroTraitEffect): HeroTrait => ({ name, description: 'A talent.', level: 3, ...(effect && { effect }) });
const support = (kind: 'heal' | 'buff' | 'combo' | 'item'): HeroTraitEffect => ({ kind: 'support', support: kind, target: 'ally', amount: 1 });
const fight = (status: 'active' | 'defeated') => ({ status: 'active', enemies: [{ status }] }) as unknown as EncounterState;

const traitsFor = (effect: HeroTraitEffect | undefined, party: Character[] = [], extra: Partial<AIInput> = {}) =>
  choiceTraitsFor({ party: [makeHero('Tumble', { traits: [trait('Gift', effect)] }), ...party], activeCharacterId: 'Tumble', ...extra } as AIInput);

describe('choiceTraitsFor', () => {
  it('offers a heal trait only while a standing teammate is hurt', () => {
    expect(traitsFor(support('heal'), [makeHero('Orla', { hp: 4 }), makeHero('Quill')])).toEqual([{ name: 'Gift', use: 'heal a hurt ally (Orla)' }]);
    expect(traitsFor(support('heal'), [makeHero('Orla')])).toEqual([]);
    expect(traitsFor(support('heal'), [makeHero('Orla', { hp: 0, status: 'downed' })])).toEqual([]);
  });

  it('offers buff and item traits only with an ally they can help', () => {
    const potion = { id: 'i', name: 'Potion', description: '', statBonuses: {} };
    expect(traitsFor(support('buff'), [makeHero('Orla')])).toEqual([{ name: 'Gift', use: 'give an ally a boost' }]);
    expect(traitsFor(support('buff'))).toEqual([]);
    expect(traitsFor(support('item'), [makeHero('Orla', { inventory: [potion] })])).toEqual([{ name: 'Gift', use: 'improve an item an ally carries (Orla)' }]);
    expect(traitsFor(support('item'), [makeHero('Orla')])).toEqual([]);
  });

  it('offers a school damage trait only against a standing enemy', () => {
    const fire: HeroTraitEffect = { kind: 'school_damage', school: 'fire', bonus: 1 };
    expect(traitsFor(fire, [], { encounterState: fight('active') })).toEqual([{ name: 'Gift', use: 'attack an enemy with fire' }]);
    expect(traitsFor(fire, [], { encounterState: fight('defeated') })).toEqual([]);
    expect(traitsFor(fire)).toEqual([]);
  });

  it('allows story perks without asking for them, and never protection or combo traits', () => {
    expect(traitsFor({ kind: 'story_perk' })).toEqual([{ name: 'Gift' }]);
    expect(traitsFor(undefined)).toEqual([{ name: 'Gift' }]);
    expect(traitsFor({ kind: 'school_protection', school: 'frost', amount: 1 })).toEqual([]);
    expect(traitsFor(support('combo'), [makeHero('Orla')])).toEqual([]);
  });

  it('has nothing in one-evening adventures', () => {
    expect(traitsFor({ kind: 'story_perk' }, [], { adventure: { format: 'one_evening' } as AIInput['adventure'] })).toEqual([]);
  });
});
