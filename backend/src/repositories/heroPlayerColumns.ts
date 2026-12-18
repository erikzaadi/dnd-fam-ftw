import { AI_HERO_ROLES, DEFAULT_AI_HERO_ROLE } from '@dnd-fam-ftw/shared';
import type { AiHeroRole, Character } from '../types.js';

// Row mapping for characters.played_by and characters.ai_role (AI heroes, #376).
// A family hero reads with neither field, so heroes from before AI heroes look the same.
// An unknown stored role reads as the default role; a family hero never keeps a role.

export type HeroPlayerRow = { played_by: string | null; ai_role: string | null };

const isRole = (value: unknown): value is AiHeroRole => typeof value === 'string' && (AI_HERO_ROLES as readonly string[]).includes(value);

export const readHeroPlayer = (row: Partial<HeroPlayerRow>): Pick<Character, 'playedBy' | 'aiRole'> =>
  row.played_by === 'ai'
    ? { playedBy: 'ai', aiRole: isRole(row.ai_role) ? row.ai_role : DEFAULT_AI_HERO_ROLE }
    : {};

export const writeHeroPlayer = (hero: Pick<Character, 'playedBy' | 'aiRole'>): HeroPlayerRow =>
  hero.playedBy === 'ai'
    ? { played_by: 'ai', ai_role: isRole(hero.aiRole) ? hero.aiRole : DEFAULT_AI_HERO_ROLE }
    : { played_by: 'family', ai_role: null };
