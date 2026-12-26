import { describe, expect, it } from 'vitest';
import { MAX_TRAIT_BONUS, clampTraitEffect, describeTraitEffect, describeTraitWhen, shortTraitWhen, parseTraitEffect, traitEffectCap } from '@dnd-fam-ftw/shared';
import type { HeroTraitEffect } from '../types.js';
import { readHeroTraits } from '../repositories/heroTraitColumns.js';

describe('traitEffectCap', () => {
  it('grows with the trait level up to +5 at level 10', () => {
    expect([3, 6, 9, 10].map(level => traitEffectCap(level))).toEqual([2, 3, 4, MAX_TRAIT_BONUS]);
    expect(traitEffectCap(1)).toBe(1);
    expect(traitEffectCap(42)).toBe(MAX_TRAIT_BONUS);
  });

  it('caps team-wide effects lower than single-ally ones', () => {
    for (const level of [3, 6, 9, 10]) {
      expect(traitEffectCap(level, 'team')).toBeLessThan(traitEffectCap(level, 'ally'));
    }
    expect(traitEffectCap(3, 'team')).toBe(1);
    expect(traitEffectCap(10, 'team')).toBe(4);
  });
});

describe('clampTraitEffect and parseTraitEffect', () => {
  it('caps every number by the level, and team-wide support lower than single-ally', () => {
    expect(clampTraitEffect({ kind: 'school_damage', school: 'fire', bonus: 9 }, 3)).toEqual({ kind: 'school_damage', school: 'fire', bonus: 2 });
    expect(clampTraitEffect({ kind: 'school_protection', school: 'frost', amount: 9 }, 10)).toEqual({ kind: 'school_protection', school: 'frost', amount: 5 });
    expect(clampTraitEffect({ kind: 'support', support: 'heal', target: 'ally', amount: 9 }, 6)).toMatchObject({ amount: 3 });
    expect(clampTraitEffect({ kind: 'support', support: 'heal', target: 'team', amount: 9 }, 6)).toMatchObject({ amount: 2 });
    expect(clampTraitEffect({ kind: 'school_damage', school: 'fire', bonus: -4 }, 6)).toMatchObject({ bonus: 1 });
  });

  it('reads effects from untrusted JSON and drops what it cannot read', () => {
    expect(parseTraitEffect({ kind: 'school_damage', school: ' Fire ', bonus: 2 }, 6)).toEqual({ kind: 'school_damage', school: 'fire', bonus: 2 });
    expect(parseTraitEffect({ kind: 'story_perk', bonus: 99 }, 6)).toEqual({ kind: 'story_perk' });
    expect(parseTraitEffect({ kind: 'school_damage', school: 'lava', bonus: 2 }, 6)).toBeUndefined();
    expect(parseTraitEffect({ kind: 'support', support: 'heal', target: 'everyone', amount: 2 }, 6)).toBeUndefined();
    expect(parseTraitEffect({ kind: 'roll_bonus', amount: 5 }, 6)).toBeUndefined();
    expect(parseTraitEffect('fire', 6)).toBeUndefined();
  });

  it('describes effects in plain words', () => {
    expect(describeTraitEffect({ kind: 'school_damage', school: 'fire', bonus: 2 })).toBe('+2 fire damage');
    expect(describeTraitEffect({ kind: 'school_protection', school: 'frost', amount: 2 })).toBe('frost protection 2');
    expect(describeTraitEffect({ kind: 'support', support: 'heal', target: 'team', amount: 1 })).toBe('+1 healing for the whole team');
  });
});

describe('describeTraitWhen', () => {
  const roll = ' Works on a successful roll.';
  it('says when each effect kicks in and what it adds', () => {
    const cases: Array<[HeroTraitEffect, string]> = [
      [{ kind: 'support', support: 'heal', target: 'ally', amount: 2 }, `Adds +2 healing when Tumble heals a teammate.${roll}`],
      [{ kind: 'support', support: 'heal', target: 'team', amount: 1 }, `Adds +1 healing for each teammate Tumble heals.${roll}`],
      [{ kind: 'support', support: 'buff', target: 'ally', amount: 2 }, `Tumble's boosts on a teammate are 2 stronger.${roll}`],
      [{ kind: 'support', support: 'buff', target: 'team', amount: 1 }, `Tumble's boosts on each teammate are 1 stronger.${roll}`],
      [{ kind: 'support', support: 'combo', target: 'ally', amount: 2 }, `Adds +2 when Tumble helps a teammate in a team move.${roll}`],
      [{ kind: 'support', support: 'combo', target: 'team', amount: 1 }, `Adds +1 when Tumble helps a teammate in a team move.${roll}`],
      [{ kind: 'support', support: 'item', target: 'ally', amount: 2 }, `Adds +2 when Tumble powers up a teammate's item.${roll}`],
      [{ kind: 'support', support: 'item', target: 'team', amount: 1 }, `Adds +1 to each teammate's item Tumble powers up.${roll}`],
      [{ kind: 'school_damage', school: 'fire', bonus: 2 }, `Adds +2 damage when Tumble hits with fire.${roll}`],
      [{ kind: 'school_protection', school: 'frost', amount: 2 }, 'Tumble takes 2 less frost damage.'],
      [{ kind: 'story_perk' }, 'The DM brings this into the story.'],
    ];
    for (const [effect, line] of cases) {
      expect(describeTraitWhen(effect, 'Tumble')).toBe(line);
    }
  });

  it('has a short form that fits in brackets after the name', () => {
    const short = (effect: HeroTraitEffect) => shortTraitWhen(describeTraitWhen(effect, 'Tumble'), 'Tumble');
    expect(short({ kind: 'support', support: 'heal', target: 'ally', amount: 2 })).toBe('adds +2 healing when Tumble heals a teammate');
    expect(short({ kind: 'support', support: 'buff', target: 'ally', amount: 2 })).toBe('Tumble\'s boosts on a teammate are 2 stronger');
    expect(short({ kind: 'school_protection', school: 'frost', amount: 2 })).toBe('Tumble takes 2 less frost damage');
    expect(short({ kind: 'story_perk' })).toBe('the DM brings this into the story');
  });
});

describe('stored trait effects', () => {
  it('re-caps a stored effect by its trait level, drops an unreadable one and keeps the trait', () => {
    const { traits } = readHeroTraits({
      traits: JSON.stringify([
        { name: 'Ember Knack', description: 'Sparks fly.', level: 3, effect: { kind: 'school_damage', school: 'fire', bonus: 5 } },
        { name: 'Odd Gift', description: 'Strange.', level: 6, effect: { kind: 'roll_bonus', amount: 5 } },
        { name: 'Old Trick', description: 'From before effects.' },
      ]),
      trait_offer: null,
    });
    expect(traits).toEqual([
      { name: 'Ember Knack', description: 'Sparks fly.', level: 3, effect: { kind: 'school_damage', school: 'fire', bonus: 2 } },
      { name: 'Odd Gift', description: 'Strange.', level: 6 },
      { name: 'Old Trick', description: 'From before effects.' },
    ]);
  });
});
