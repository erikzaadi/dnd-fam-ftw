// Hero levels and XP: the one config for award amounts and the level curve.
// Only long-lived adventures award XP; awarding itself lives in the backend.

export const MIN_HERO_LEVEL = 1;
export const MAX_HERO_LEVEL = 10;

export type XpAwardKind = 'encounter_end' | 'finale_resolved' | 'chapter_completed' | 'riddle_solved' | 'npc_deal' | 'support';

// Story awards: non-combat wins, recorded on the chapter so each pays at most once.
export type StoryXpAwardKind = Extract<XpAwardKind, 'riddle_solved' | 'npc_deal'>;

// Riddle and NPC deal awards a chapter can pay, together, so neither can be farmed.
export const MAX_STORY_XP_AWARDS_PER_CHAPTER = 3;

// Awards every hero in the party gets. The support award goes to one hero only.
export type PartyXpAwardKind = Exclude<XpAwardKind, 'support'>;

// XP per award: for each hero in the party, or for the one hero who earned a support award
// (helping another hero during an encounter, at most once per hero per encounter).
export const XP_AWARDS: Readonly<Record<XpAwardKind, number>> = {
  encounter_end: 25,
  finale_resolved: 75,
  chapter_completed: 100,
  riddle_solved: 15,
  npc_deal: 15,
  support: 10,
};

// Total XP needed to reach each level: index 0 is level 1, index 9 is level 10.
// Level 2 comes early (two encounter wins, or a finale) so a fresh party levels up in
// its first game night. A chapter with a few encounters and a finale is worth roughly
// 250 XP, so level 10 takes around 18 chapters of a long campaign.
export const LEVEL_XP_THRESHOLDS: readonly number[] = [0, 50, 350, 650, 1050, 1550, 2150, 2850, 3650, 4550];

// The title a hero carries at the max level, shown with the level and named in narration.
export const MAX_LEVEL_TITLE = 'Ten-acious';

// "Level 10, Ten-acious" at the max level, "Level 4" below it.
export const levelLabel = (level: number): string =>
  level >= MAX_HERO_LEVEL ? `Level ${MAX_HERO_LEVEL}, ${MAX_LEVEL_TITLE}` : `Level ${Math.max(MIN_HERO_LEVEL, Math.floor(level))}`;

// Long-lived adventures: max HP grows by this much for every level gained. Stats don't change.
export const MAX_HP_PER_LEVEL = 2;

// A hero's max HP at a level, from their level 1 max HP.
export const maxHpForLevel = (startingMaxHp: number, level: number): number =>
  startingMaxHp + MAX_HP_PER_LEVEL * (Math.min(MAX_HERO_LEVEL, Math.max(MIN_HERO_LEVEL, Math.floor(level))) - MIN_HERO_LEVEL);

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

// Difficulty scaling for long-lived adventures. The offset is added to every roll's
// difficulty target and grows the HP of new encounter enemies, so a leveled party
// still meets real challenges. A level 1 to 3 party sees today's numbers exactly.
export const MAX_DIFFICULTY_OFFSET = 3;

// Each step of offset adds this share of an enemy's base HP.
const ENEMY_HP_SCALE_PER_OFFSET = 0.15;

// Average level of the party, rounded down. Heroes without a level count as level 1.
export const partyAverageLevel = (levels: readonly (number | undefined)[]): number => {
  if (levels.length === 0) {
    return MIN_HERO_LEVEL;
  }
  const clamped = levels.map(level => Math.min(MAX_HERO_LEVEL, Math.max(MIN_HERO_LEVEL, Math.floor(level ?? MIN_HERO_LEVEL))));
  return Math.floor(clamped.reduce((sum, level) => sum + level, 0) / clamped.length);
};

// +0 at levels 1 to 3, +1 at 4 to 6, +2 at 7 to 9, +3 at level 10.
export const difficultyOffsetForLevel = (averageLevel: number): number => {
  const level = Math.min(MAX_HERO_LEVEL, Math.max(MIN_HERO_LEVEL, Math.floor(averageLevel)));
  return Math.min(MAX_DIFFICULTY_OFFSET, Math.floor((level - 1) / 3));
};

// The difficulty offset for a party: always 0 outside long-lived adventures.
export const partyDifficultyOffset = (
  format: string | undefined,
  party: readonly { level?: number }[],
): number => (format === 'long_lived' ? difficultyOffsetForLevel(partyAverageLevel(party.map(hero => hero.level))) : 0);

// An enemy's HP for a given offset. Enemies with no HP (hazards) stay at 0.
export const scaleEnemyHp = (hp: number, offset: number): number => {
  if (hp <= 0 || offset <= 0) {
    return hp;
  }
  return Math.round(hp * (1 + ENEMY_HP_SCALE_PER_OFFSET * offset));
};

// Hero traits (long-lived adventures): a hero is offered traits at these levels, one
// offer per level. An offer holds three choices; the max level grants one bigger
// signature trait with no pick.
export const TRAIT_LEVELS: readonly number[] = [3, 6, 9, 10];
export const SIGNATURE_TRAIT_LEVEL = MAX_HERO_LEVEL;
export const TRAIT_OFFER_SIZE = 3;

type TraitProgress = { level?: number; traits?: ReadonlyArray<{ level?: number }>; traitOffer?: unknown };

// The lowest trait level the hero has reached and not yet claimed with a trait, or null.
// A pending offer comes first: a hero holds one offer at a time.
export const nextTraitOfferLevel = (hero: TraitProgress): number | null => {
  if (hero.traitOffer) {
    return null;
  }
  const level = hero.level ?? MIN_HERO_LEVEL;
  const claimed = new Set((hero.traits ?? []).map(trait => trait.level));
  return TRAIT_LEVELS.find(traitLevel => traitLevel <= level && !claimed.has(traitLevel)) ?? null;
};
