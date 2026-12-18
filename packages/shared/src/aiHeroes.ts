import type { AiHeroRole, Character, HeroPlayedBy } from './types.js';

// AI heroes (#376): who plays a hero, and the roles an AI hero can take.
export const HERO_PLAYED_BY: readonly HeroPlayedBy[] = ['family', 'ai'];
export const AI_HERO_ROLES: readonly AiHeroRole[] = ['healer', 'tank', 'helper'];
// The role an AI hero gets when none is named.
export const DEFAULT_AI_HERO_ROLE: AiHeroRole = 'helper';

export const isAiHero = (hero: Pick<Character, 'playedBy'>): boolean => hero.playedBy === 'ai';

// A party always keeps at least one family hero. An empty party has none to keep yet.
export const partyKeepsFamilyHero = (party: readonly Pick<Character, 'playedBy'>[]): boolean =>
  party.length === 0 || party.some(hero => !isAiHero(hero));
