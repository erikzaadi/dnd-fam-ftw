import type { Character } from './types.js';

// "Generate heroes for me" in the campaign wizard's Apprentice flow: a balanced party
// rolled from the same hero lists Quick Start uses, with no AI call.

export const GENERATED_PARTY_MIN = 1;
export const GENERATED_PARTY_MAX = 4;
export const GENERATED_PARTY_DEFAULT = 3;

// One rolled hero, as previewed and as sent back when the adventure is created.
export type GeneratedHero = Pick<Character, 'name' | 'class' | 'species' | 'quirk' | 'stats'>;

// GET /characters/generated-party?size=N
export interface GeneratedPartyResponse {
  heroes: GeneratedHero[];
}

// POST /character/create-party
export interface CreatePartyRequest {
  sessionId: string;
  heroes: GeneratedHero[];
}
