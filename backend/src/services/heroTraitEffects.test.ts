import { describe, expect, it } from 'vitest';
import { MAX_TRAIT_BONUS, clampTraitEffect, describeTraitEffect, parseTraitEffect, traitEffectCap } from '@dnd-fam-ftw/shared';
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
