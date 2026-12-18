import type { Character } from './types.js';

// "Generate heroes for me" in the campaign wizard's Apprentice flow: a balanced party
// rolled from the same hero lists Quick Start uses, with no AI call.

export const GENERATED_PARTY_MIN = 1;
export const GENERATED_PARTY_MAX = 4;
export const GENERATED_PARTY_DEFAULT = 3;
// The wizard can add one AI hero (#376) on top of the family's heroes.
export const GENERATED_PARTY_MAX_AI = 1;

// One rolled hero, as previewed and as sent back when the adventure is created.
// An AI hero carries playedBy 'ai' and its role; a family hero carries neither.
export type GeneratedHero = Pick<Character, 'name' | 'class' | 'species' | 'quirk' | 'stats' | 'playedBy' | 'aiRole'>;

// GET /characters/generated-party?size=N[&aiRole=healer|tank|helper]: N family heroes,
// plus one AI hero with that role when aiRole is given.
export interface GeneratedPartyResponse {
  heroes: GeneratedHero[];
}

// POST /character/create-party
export interface CreatePartyRequest {
  sessionId: string;
  heroes: GeneratedHero[];
}
