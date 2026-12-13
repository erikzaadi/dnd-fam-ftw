import { describe, expect, it, vi } from 'vitest';
import { nextTraitOfferLevel } from '@dnd-fam-ftw/shared';
import type { Character } from '../types.js';
import { buildTraitOffer, traitOfferPrompt, type TraitAsker } from './heroTraitOfferService.js';

const hero = (overrides: Partial<Character> = {}): Character => ({
  id: 'pip',
  name: 'Pip',
  class: 'Rogue',
  species: 'Halfling',
  quirk: 'Always hungry',
  hp: 10,
  max_hp: 10,
  status: 'active',
  stats: { might: 1, magic: 1, mischief: 3 },
  inventory: [],
  ...overrides,
});

const trait = (name: string, support = false) => ({ name, description: `${name} helps.`, support });

describe('nextTraitOfferLevel', () => {
  it('offers at levels 3, 6, 9 and 10 only', () => {
    expect([1, 2, 3, 4, 5].map(level => nextTraitOfferLevel({ level }))).toEqual([null, null, 3, 3, 3]);
    expect(nextTraitOfferLevel({ level: 6, traits: [{ level: 3 }] })).toBe(6);
    expect(nextTraitOfferLevel({ level: 8, traits: [{ level: 3 }, { level: 6 }] })).toBeNull();
    expect(nextTraitOfferLevel({ level: 10, traits: [{ level: 3 }, { level: 6 }, { level: 9 }] })).toBe(10);
    expect(nextTraitOfferLevel({ level: 10, traits: [{ level: 3 }, { level: 6 }, { level: 9 }, { level: 10 }] })).toBeNull();
  });

  it('offers once per level: the lowest unclaimed one first, and nothing while an offer waits', () => {
    expect(nextTraitOfferLevel({ level: 7 })).toBe(3);
    expect(nextTraitOfferLevel({ level: 7, traitOffer: { level: 3, options: [] } })).toBeNull();
    expect(nextTraitOfferLevel({ level: 3, traits: [{ level: 3 }] })).toBeNull();
  });
});

describe('trait offer effects', () => {
  it('caps AI effects by the offer level and counts a trait as support only with a support effect', async () => {
    const ask = vi.fn<TraitAsker>().mockResolvedValue({ traits: [
      { name: 'Ember Knack', description: 'Sparks fly.', effect: { kind: 'school_damage', school: 'fire', bonus: 9 } },
      { name: 'Group Hug', description: 'Everyone feels better.', support: false, effect: { kind: 'support', support: 'heal', target: 'team', amount: 9 } },
      { name: 'Fake Helper', description: 'Claims to help.', support: true, effect: { kind: 'story_perk' } },
    ] });
    const offer = await buildTraitOffer({ hero: hero({ level: 3 }), level: 3 }, ask);
    expect(offer.options.map(option => option.effect)).toEqual([
      { kind: 'school_damage', school: 'fire', bonus: 2 },
      { kind: 'support', support: 'heal', target: 'team', amount: 1 },
      { kind: 'story_perk' },
    ]);
    expect(offer.options.map(option => option.support === true)).toEqual([false, true, false]);
  });

  it('gives a trait with no usable effect a story perk, or a single-ally heal when it claims to support', async () => {
    const ask = vi.fn<TraitAsker>().mockResolvedValue({ traits: [
      { name: 'Lucky', description: 'Things go right.', effect: { kind: 'roll_bonus', amount: 5 } },
      { name: 'Soup Share', description: 'Shares soup.', support: true },
      { name: 'Hum', description: 'Hums.' },
    ] });
    const offer = await buildTraitOffer({ hero: hero({ level: 6 }), level: 6 }, ask);
    expect(offer.options.map(option => option.effect)).toEqual([
      { kind: 'story_perk' },
      { kind: 'support', support: 'heal', target: 'ally', amount: 3 },
      { kind: 'story_perk' },
    ]);
  });

  it('gives built-in traits effects at the cap for their level', async () => {
    const offer = await buildTraitOffer({ hero: hero({ level: 10 }), level: 10 }, vi.fn<TraitAsker>().mockResolvedValue(null));
    expect(offer.options[0].effect).toEqual({ kind: 'support', support: 'heal', target: 'team', amount: 4 });
  });
});

describe('buildTraitOffer', () => {
  it('keeps a valid set of three with a support trait, tagged with the level', async () => {
    const ask = vi.fn<TraitAsker>().mockResolvedValue({ traits: [trait('Sneaky Snack'), trait('Shared Picnic', true), trait('Pocket Map')] });

    const offer = await buildTraitOffer({ hero: hero({ level: 3 }), level: 3 }, ask);

    expect(ask).toHaveBeenCalledTimes(1);
    expect(offer).toEqual({
      level: 3,
      options: [
        { name: 'Sneaky Snack', description: 'Sneaky Snack helps.', level: 3, effect: { kind: 'story_perk' } },
        { name: 'Shared Picnic', description: 'Shared Picnic helps.', support: true, level: 3, effect: { kind: 'support', support: 'heal', target: 'ally', amount: 2 } },
        { name: 'Pocket Map', description: 'Pocket Map helps.', level: 3, effect: { kind: 'story_perk' } },
      ],
    });
  });

  it('asks once more when a set has no support trait', async () => {
    const ask = vi.fn<TraitAsker>()
      .mockResolvedValueOnce({ traits: [trait('A'), trait('B'), trait('C')] })
      .mockResolvedValueOnce({ traits: [trait('D'), trait('E', true), trait('F')] });

    const offer = await buildTraitOffer({ hero: hero(), level: 6 }, ask);

    expect(ask).toHaveBeenCalledTimes(2);
    expect(ask.mock.calls[1][1]).toBe(2);
    expect(offer.options.map(option => option.name)).toEqual(['D', 'E', 'F']);
  });

  it('repairs a set that still has no support trait with a built-in one', async () => {
    const ask = vi.fn<TraitAsker>().mockResolvedValue({ traits: [trait('A'), trait('B'), trait('C')] });

    const offer = await buildTraitOffer({ hero: hero(), level: 9 }, ask);

    expect(ask).toHaveBeenCalledTimes(2);
    expect(offer.options).toHaveLength(3);
    expect(offer.options.slice(0, 2).map(option => option.name)).toEqual(['A', 'B']);
    expect(offer.options[2]).toMatchObject({ support: true, level: 9 });
  });

  it('offers one signature trait at level 10', async () => {
    const ask = vi.fn<TraitAsker>().mockResolvedValue({ traits: [trait('Legendary Appetite'), trait('Extra')] });

    const offer = await buildTraitOffer({ hero: hero(), level: 10 }, ask);

    expect(offer).toEqual({ level: 10, options: [{ name: 'Legendary Appetite', description: 'Legendary Appetite helps.', level: 10, effect: { kind: 'story_perk' } }] });
  });

  it('skips duplicates of existing traits and falls back to built-in traits when the AI gives nothing usable', async () => {
    const ask = vi.fn<TraitAsker>().mockResolvedValue({ traits: [trait('Old Trick', true), { name: '', description: 'x' }] });

    const offer = await buildTraitOffer({ hero: hero({ traits: [{ name: 'Old Trick', description: 'Known.', level: 3 }] }), level: 6 }, ask);

    expect(offer.options).toHaveLength(3);
    expect(offer.options.some(option => option.name === 'Old Trick')).toBe(false);
    expect(offer.options.some(option => option.support)).toBe(true);
    expect(offer.options.every(option => option.level === 6)).toBe(true);
  });
});

describe('traitOfferPrompt', () => {
  it('includes the DM Prep trait themes when there are some', () => {
    const prompt = traitOfferPrompt({ hero: hero({ level: 3 }), level: 3, traitThemes: 'The Bell Order teaches sound magic.' }, 1);
    expect(prompt).toContain('Trait themes of this world: The Bell Order teaches sound magic.');
    expect(prompt).toContain('At least 1 of them must be a support trait');
  });

  it('leaves the themes out when the brief has none', () => {
    expect(traitOfferPrompt({ hero: hero({ level: 3 }), level: 3 }, 1)).not.toContain('Trait themes');
  });
});
