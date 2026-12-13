import { MAX_HERO_LEVEL } from '@dnd-fam-ftw/shared';
import type { Character } from '../types';

export interface LevelUp {
  heroId: string;
  name: string;
  level: number;
  avatarUrl?: string;
  // Level 10: the bigger celebration with the Ten-acious title.
  maxLevel: boolean;
}

// Each hero's level by id, the baseline the next party is compared against.
export type PartyLevels = ReadonlyMap<string, number>;

export const partyLevels = (party: readonly Character[]): PartyLevels =>
  new Map(party.map(hero => [hero.id, hero.level ?? 1]));

// Heroes whose level went up since the baseline, in party order. Heroes new to the
// party are not level-ups. Only long-lived adventures have levels.
export const detectLevelUps = (
  previous: PartyLevels,
  party: readonly Character[],
  format: string | undefined,
): LevelUp[] => {
  if (format !== 'long_lived') {
    return [];
  }
  return party.flatMap(hero => {
    const before = previous.get(hero.id);
    const level = hero.level ?? 1;
    if (before === undefined || level <= before) {
      return [];
    }
    return [{
      heroId: hero.id,
      name: hero.name,
      level,
      ...(hero.avatarUrl && { avatarUrl: hero.avatarUrl }),
      maxLevel: level >= MAX_HERO_LEVEL,
    }];
  });
};
