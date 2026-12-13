import { describe, expect, it } from 'vitest';
import { LEVEL_XP_THRESHOLDS, MAX_HERO_LEVEL, XP_AWARDS, levelForXp, levelProgress } from '@dnd-fam-ftw/shared';

describe('hero level curve', () => {
  it('has one rising threshold per level, starting at 0', () => {
    expect(LEVEL_XP_THRESHOLDS).toHaveLength(MAX_HERO_LEVEL);
    expect(LEVEL_XP_THRESHOLDS[0]).toBe(0);
    for (let i = 1; i < LEVEL_XP_THRESHOLDS.length; i++) {
      expect(LEVEL_XP_THRESHOLDS[i]).toBeGreaterThan(LEVEL_XP_THRESHOLDS[i - 1]);
    }
  });

  it('gives each level exactly at its threshold', () => {
    LEVEL_XP_THRESHOLDS.forEach((threshold, index) => {
      expect(levelForXp(threshold)).toBe(index + 1);
      if (threshold > 0) {
        expect(levelForXp(threshold - 1)).toBe(index);
      }
    });
  });

  it('caps the level at 10', () => {
    expect(levelForXp(LEVEL_XP_THRESHOLDS[MAX_HERO_LEVEL - 1])).toBe(10);
    expect(levelForXp(1_000_000)).toBe(10);
  });

  it('treats negative, fractional and invalid XP safely', () => {
    expect(levelForXp(-50)).toBe(1);
    expect(levelForXp(Number.NaN)).toBe(1);
    expect(levelForXp(149.9)).toBe(1);
  });

  it('takes a long campaign to reach level 10', () => {
    const chapter = XP_AWARDS.encounter_end * 3 + XP_AWARDS.finale_resolved + XP_AWARDS.chapter_completed;
    expect(LEVEL_XP_THRESHOLDS[MAX_HERO_LEVEL - 1] / chapter).toBeGreaterThanOrEqual(15);
  });
});

describe('levelProgress', () => {
  it('reports progress within the current level', () => {
    expect(levelProgress(0)).toEqual({ level: 1, xp: 0, xpIntoLevel: 0, xpToNextLevel: 150, levelSpan: 150 });
    expect(levelProgress(400)).toEqual({ level: 3, xp: 400, xpIntoLevel: 50, xpToNextLevel: 250, levelSpan: 300 });
  });

  it('has no next level at the cap', () => {
    const top = LEVEL_XP_THRESHOLDS[MAX_HERO_LEVEL - 1];
    expect(levelProgress(top + 100)).toEqual({ level: 10, xp: top + 100, xpIntoLevel: 100, xpToNextLevel: null, levelSpan: null });
  });
});
