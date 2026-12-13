// Hero levels and XP: the one config for award amounts and the level curve.
// Only long-lived adventures award XP; awarding itself lives in the backend.

export const MIN_HERO_LEVEL = 1;
export const MAX_HERO_LEVEL = 10;

export type XpAwardKind = 'encounter_end' | 'finale_resolved' | 'chapter_completed';

// XP each hero in the party gets per award.
export const XP_AWARDS: Readonly<Record<XpAwardKind, number>> = {
  encounter_end: 25,
  finale_resolved: 75,
  chapter_completed: 100,
};

// Total XP needed to reach each level: index 0 is level 1, index 9 is level 10.
// A chapter with a few encounters and a finale is worth roughly 250 XP, so level 10
// takes around 18 chapters of a long campaign.
export const LEVEL_XP_THRESHOLDS: readonly number[] = [0, 150, 350, 650, 1050, 1550, 2150, 2850, 3650, 4550];

export interface LevelProgress {
  level: number;
  xp: number;
  // XP earned since reaching the current level.
  xpIntoLevel: number;
  // XP still needed for the next level; null at the max level.
  xpToNextLevel: number | null;
  // XP span of the current level; null at the max level.
  levelSpan: number | null;
}

const normalizeXp = (xp: number): number => (Number.isFinite(xp) && xp > 0 ? Math.floor(xp) : 0);

export const levelForXp = (xp: number): number => {
  const total = normalizeXp(xp);
  let level = MIN_HERO_LEVEL;
  for (let i = 1; i < LEVEL_XP_THRESHOLDS.length; i++) {
    if (total >= LEVEL_XP_THRESHOLDS[i]) {
      level = i + 1;
    }
  }
  return Math.min(level, MAX_HERO_LEVEL);
};

export const levelProgress = (xp: number): LevelProgress => {
  const total = normalizeXp(xp);
  const level = levelForXp(total);
  const levelStart = LEVEL_XP_THRESHOLDS[level - 1];
  if (level >= MAX_HERO_LEVEL) {
    return { level, xp: total, xpIntoLevel: total - levelStart, xpToNextLevel: null, levelSpan: null };
  }
  const nextStart = LEVEL_XP_THRESHOLDS[level];
  return {
    level,
    xp: total,
    xpIntoLevel: total - levelStart,
    xpToNextLevel: nextStart - total,
    levelSpan: nextStart - levelStart,
  };
};
