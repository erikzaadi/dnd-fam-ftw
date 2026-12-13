import { MAX_HERO_LEVEL, MIN_HERO_LEVEL, levelForXp } from '@dnd-fam-ftw/shared';
import type { Character } from '../types.js';

// Row mapping for the characters.level and characters.xp columns.

export const readHeroProgress = (row: { level: number | null; xp: number | null }): { level: number; xp: number } => {
  const xp = row.xp != null && row.xp > 0 ? row.xp : 0;
  const level = row.level != null ? Math.min(Math.max(row.level, MIN_HERO_LEVEL), MAX_HERO_LEVEL) : MIN_HERO_LEVEL;
  return { level, xp };
};

// The stored level always follows the stored XP, so the two cannot drift apart.
export const writeHeroProgress = (char: Pick<Character, 'xp'>): { level: number; xp: number } => {
  const xp = char.xp != null && Number.isFinite(char.xp) && char.xp > 0 ? Math.floor(char.xp) : 0;
  return { level: levelForXp(xp), xp };
};
