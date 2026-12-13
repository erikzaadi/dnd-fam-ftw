import { describe, expect, it } from 'vitest';
import { LEVEL_XP_THRESHOLDS, MAX_HERO_LEVEL, XP_AWARDS, difficultyOffsetForLevel, levelForXp, levelProgress, partyAverageLevel, partyDifficultyOffset, scaleEnemyHp } from '@dnd-fam-ftw/shared';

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
    expect(levelForXp(49.9)).toBe(1);
  });

  it('reaches level 2 at 50 XP, two encounter wins or a finale, and keeps the rest of the curve', () => {
    expect(levelForXp(50)).toBe(2);
    expect(levelForXp(49)).toBe(1);
    expect(levelForXp(XP_AWARDS.encounter_end * 2)).toBe(2);
    expect(levelForXp(XP_AWARDS.finale_resolved)).toBe(2);
    expect(LEVEL_XP_THRESHOLDS.slice(2)).toEqual([350, 650, 1050, 1550, 2150, 2850, 3650, 4550]);
  });

  it('takes a long campaign to reach level 10', () => {
    const chapter = XP_AWARDS.encounter_end * 3 + XP_AWARDS.finale_resolved + XP_AWARDS.chapter_completed;
    expect(LEVEL_XP_THRESHOLDS[MAX_HERO_LEVEL - 1] / chapter).toBeGreaterThanOrEqual(15);
  });
});

describe('levelProgress', () => {
  it('reports progress within the current level', () => {
    expect(levelProgress(0)).toEqual({ level: 1, xp: 0, xpIntoLevel: 0, xpToNextLevel: 50, levelSpan: 50 });
    expect(levelProgress(400)).toEqual({ level: 3, xp: 400, xpIntoLevel: 50, xpToNextLevel: 250, levelSpan: 300 });
  });

  it('has no next level at the cap', () => {
    const top = LEVEL_XP_THRESHOLDS[MAX_HERO_LEVEL - 1];
    expect(levelProgress(top + 100)).toEqual({ level: 10, xp: top + 100, xpIntoLevel: 100, xpToNextLevel: null, levelSpan: null });
  });
});

describe('difficulty scaling', () => {
  it('keeps a level 1 party on today\'s numbers', () => {
    expect(difficultyOffsetForLevel(1)).toBe(0);
    expect(partyDifficultyOffset('long_lived', [{ level: 1 }, { level: 1 }])).toBe(0);
    expect(scaleEnemyHp(6, 0)).toBe(6);
  });

  it('rises gently to +3 at level 10', () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(difficultyOffsetForLevel)).toEqual([0, 0, 0, 1, 1, 1, 2, 2, 2, 3]);
    expect(difficultyOffsetForLevel(25)).toBe(3);
    expect(difficultyOffsetForLevel(0)).toBe(0);
  });

  it('uses the party average level, rounded down', () => {
    expect(partyAverageLevel([4, 4, 3])).toBe(3);
    expect(partyAverageLevel([4, 5])).toBe(4);
    expect(partyAverageLevel([undefined, 7])).toBe(4);
    expect(partyAverageLevel([])).toBe(1);
    expect(partyDifficultyOffset('long_lived', [{ level: 7 }, { level: 7 }])).toBe(2);
  });

  it('never applies outside long-lived adventures', () => {
    const party = [{ level: 10 }, { level: 10 }];
    expect(partyDifficultyOffset('long_lived', party)).toBe(3);
    expect(partyDifficultyOffset('one_evening', party)).toBe(0);
    expect(partyDifficultyOffset(undefined, party)).toBe(0);
  });

  it('grows enemy HP with the offset and leaves hazards at 0', () => {
    expect(scaleEnemyHp(20, 1)).toBe(23);
    expect(scaleEnemyHp(20, 3)).toBe(29);
    expect(scaleEnemyHp(2, 3)).toBe(3);
    expect(scaleEnemyHp(0, 3)).toBe(0);
  });
});
