import { MAX_HERO_LEVEL, MIN_HERO_LEVEL } from './heroProgression.js';
import type { HeroTrait, HeroTraitEffect, SupportTraitKind, TraitSchool } from './types.js';

// Trait effects: every trait has one bounded effect, and the backend caps its number by
// the level the trait was offered at. Bonuses apply to damage and healing, never to a roll.

export const TRAIT_SCHOOLS: readonly TraitSchool[] = ['fire', 'frost', 'light', 'shadow', 'nature', 'storm', 'mind', 'force', 'holy', 'mechanical'];

const SUPPORT_KINDS: readonly SupportTraitKind[] = ['heal', 'buff', 'combo', 'item'];

// The biggest trait bonus, reached at level 10.
export const MAX_TRAIT_BONUS = 5;

// The cap for a trait offered at a level: 2 at level 3, 3 at level 6, 4 at level 9 and
// 5 at level 10. Team-wide support effects are capped one lower than single-ally ones.
export const traitEffectCap = (level: number, target: 'self' | 'ally' | 'team' = 'self'): number => {
  const clamped = Math.min(MAX_HERO_LEVEL, Math.max(MIN_HERO_LEVEL, Math.floor(Number.isFinite(level) ? level : MIN_HERO_LEVEL)));
  const single = clamped >= MAX_HERO_LEVEL ? MAX_TRAIT_BONUS : Math.min(MAX_TRAIT_BONUS - 1, 1 + Math.floor(clamped / 3));
  return target === 'team' ? Math.max(1, single - 1) : single;
};

const clampAmount = (value: number, cap: number): number => Math.min(cap, Math.max(1, Math.round(value)));

// Keeps an effect within the caps for its level.
export const clampTraitEffect = (effect: HeroTraitEffect, level: number): HeroTraitEffect => {
  switch (effect.kind) {
  case 'school_damage':
    return { ...effect, bonus: clampAmount(effect.bonus, traitEffectCap(level)) };
  case 'school_protection':
    return { ...effect, amount: clampAmount(effect.amount, traitEffectCap(level)) };
  case 'support':
    return { ...effect, amount: clampAmount(effect.amount, traitEffectCap(level, effect.target)) };
  default:
    return { kind: 'story_perk' };
  }
};

const isSchool = (value: unknown): value is TraitSchool => typeof value === 'string' && (TRAIT_SCHOOLS as readonly string[]).includes(value);
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

// Reads an effect from untrusted JSON (an AI offer or a stored row) and caps it.
// Anything unreadable gives undefined.
export const parseTraitEffect = (raw: unknown, level: number): HeroTraitEffect | undefined => {
  if (!raw || typeof raw !== 'object') {
    return undefined;
  }
  const value = raw as Record<string, unknown>;
  const school = typeof value.school === 'string' ? value.school.trim().toLowerCase() : value.school;
  switch (value.kind) {
  case 'school_damage':
    return isSchool(school) && isNumber(value.bonus) ? clampTraitEffect({ kind: 'school_damage', school, bonus: value.bonus }, level) : undefined;
  case 'school_protection':
    return isSchool(school) && isNumber(value.amount) ? clampTraitEffect({ kind: 'school_protection', school, amount: value.amount }, level) : undefined;
  case 'story_perk':
    return { kind: 'story_perk' };
  case 'support': {
    const support = SUPPORT_KINDS.find(kind => kind === value.support);
    const target = value.target === 'team' ? 'team' : value.target === 'ally' ? 'ally' : undefined;
    return support && target && isNumber(value.amount) ? clampTraitEffect({ kind: 'support', support, target, amount: value.amount }, level) : undefined;
  }
  default:
    return undefined;
  }
};

const SUPPORT_TEXT: Readonly<Record<SupportTraitKind, string>> = {
  heal: 'healing',
  buff: 'buff',
  combo: 'combo help',
  item: 'item boost',
};

// A short plain description, for the narrator and the hero popup: "+2 fire damage".
export const describeTraitEffect = (effect: HeroTraitEffect): string => {
  switch (effect.kind) {
  case 'school_damage':
    return `+${effect.bonus} ${effect.school} damage`;
  case 'school_protection':
    return `${effect.school} protection ${effect.amount}`;
  case 'support':
    return `+${effect.amount} ${SUPPORT_TEXT[effect.support]} for ${effect.target === 'team' ? 'the whole team' : 'one ally'}`;
  default:
    return 'story perk';
  }
};

// When a trait kicks in and what it adds, as one plain sentence without its full stop.
const traitWhenClause = (effect: HeroTraitEffect, heroName: string): string => {
  switch (effect.kind) {
  case 'school_damage':
    return `Adds +${effect.bonus} damage when ${heroName} hits with ${effect.school}`;
  case 'school_protection':
    return `${heroName} takes ${effect.amount} less ${effect.school} damage`;
  case 'support': {
    const team = effect.target === 'team';
    switch (effect.support) {
    case 'heal':
      return team ? `Adds +${effect.amount} healing for each teammate ${heroName} heals` : `Adds +${effect.amount} healing when ${heroName} heals a teammate`;
    case 'buff':
      return `${heroName}'s boosts on ${team ? 'each teammate' : 'a teammate'} are ${effect.amount} stronger`;
    case 'item':
      return team ? `Adds +${effect.amount} to each teammate's item ${heroName} powers up` : `Adds +${effect.amount} when ${heroName} powers up a teammate's item`;
    default:
      return `Adds +${effect.amount} when ${heroName} helps a teammate in a team move`;
    }
  }
  default:
    return 'The DM brings this into the story';
  }
};

// Protection always works and a story perk has no numbers; every other effect needs the
// hero's own successful roll.
const needsSuccessfulRoll = (effect: HeroTraitEffect): boolean => effect.kind === 'school_damage' || effect.kind === 'support';

// The line a trait card shows under its description, in words a kid can follow:
// "Adds +2 healing when Tumble heals a teammate. Works on a successful roll."
const SUCCESSFUL_ROLL = ' Works on a successful roll.';
export const describeTraitWhen = (effect: HeroTraitEffect, heroName: string): string =>
  `${traitWhenClause(effect, heroName)}.${needsSuccessfulRoll(effect) ? SUCCESSFUL_ROLL : ''}`;

// A describeTraitWhen() line cut short enough to sit in brackets after a trait's name:
// "adds +2 healing when Tumble heals a teammate".
export const shortTraitWhen = (line: string, heroName: string): string => {
  const clause = line.replace(SUCCESSFUL_ROLL, '').replace(/\.$/, '');
  return clause.startsWith(heroName) ? clause : `${clause.charAt(0).toLowerCase()}${clause.slice(1)}`;
};

// Reads a school from untrusted input (a stored preview or an agent's proposal).
export const parseTraitSchool = (value: unknown): TraitSchool | undefined => {
  const school = typeof value === 'string' ? value.trim().toLowerCase() : value;
  return isSchool(school) ? school : undefined;
};

// The extra damage a hero's traits add to an action of this school. The best matching
// trait applies: traits of the same school don't stack.
export const schoolDamageBonus = (traits: readonly HeroTrait[] | undefined, school: TraitSchool | undefined): number => {
  if (!school) {
    return 0;
  }
  return (traits ?? []).reduce((best, trait) =>
    trait.effect?.kind === 'school_damage' && trait.effect.school === school ? Math.max(best, trait.effect.bonus) : best, 0);
};

// How much a hero's traits reduce damage of this school that the hero takes. The best
// matching trait applies.
export const schoolProtection = (traits: readonly HeroTrait[] | undefined, school: TraitSchool | undefined): number => {
  if (!school) {
    return 0;
  }
  return (traits ?? []).reduce((best, trait) =>
    trait.effect?.kind === 'school_protection' && trait.effect.school === school ? Math.max(best, trait.effect.amount) : best, 0);
};
