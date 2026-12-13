import { z } from 'zod';
import { MAX_HERO_LEVEL, MIN_HERO_LEVEL, partyAverageLevel } from '@dnd-fam-ftw/shared';
import type { AdventureFormat, EncounterSeed, EncounterStage } from '@dnd-fam-ftw/shared';

// Encounter seeds come from AI or player-written DM Prep JSON and are checked on every
// turn. One shape check, used where seeds are parsed and where stored seeds are read,
// so no consumer ever sees a seed without a name, enemies or areas list.

const MAX_SEEDS = 4;

const SCHOOLS = ['fire', 'frost', 'light', 'shadow', 'nature', 'storm', 'mind', 'force', 'holy', 'mechanical'] as const;
const STAGES = ['early', 'mid', 'climax'] as const satisfies readonly EncounterStage[];

const name = z.string().trim().min(1);

const seedSchema = z.object({
  name,
  triggerHint: z.string().default(''),
  enemies: z.array(z.object({
    name,
    role: z.enum(['minion', 'standard', 'elite', 'boss', 'hazard']),
    weaknesses: z.array(z.object({ label: name, school: z.enum(SCHOOLS).optional() })).optional(),
    traits: z.array(z.string()).optional(),
    avatarUrl: z.string().optional(),
  })).min(1),
  // The brief prompt tells the model to omit empty keys, so "no areas" arrives as no key.
  areas: z.array(z.object({
    label: name,
    tags: z.array(z.string()).default([]),
    effect: z.string().optional(),
    imageUrl: z.string().optional(),
  })).default([]),
  objective: z.string().optional(),
  lootHint: z.string().optional(),
  // Optional level pacing. A value that doesn't fit (a typo, a level out of range) is
  // dropped rather than losing the whole seed. "Early" and "early" both work.
  stage: z.string().trim().toLowerCase().pipe(z.enum(STAGES)).optional().catch(undefined),
  minLevel: z.number().int().min(MIN_HERO_LEVEL).max(MAX_HERO_LEVEL).optional().catch(undefined),
}) satisfies z.ZodType<EncounterSeed, unknown>;

// Valid seeds (at most 4), dropping malformed ones; null when none are usable.
export const normalizeEncounterSeeds = (raw: unknown): EncounterSeed[] | null => {
  if (!Array.isArray(raw)) {
    return null;
  }
  const seeds = raw.flatMap(candidate => {
    const parsed = seedSchema.safeParse(candidate);
    return parsed.success ? [parsed.data] : [];
  });
  if (seeds.length < raw.length) {
    console.warn(`[EncounterSeeds] Dropped ${raw.length - seeds.length} malformed seed(s)`);
  }
  return seeds.length > 0 ? seeds.slice(0, MAX_SEEDS) : null;
};

// The stage that fits a party's average level: the same bands as the difficulty offset.
export const stageForLevel = (averageLevel: number): EncounterStage => {
  if (averageLevel <= 3) {
    return 'early';
  }
  return averageLevel <= 6 ? 'mid' : 'climax';
};

// The seeds that may start now. In a long-lived adventure, seeds whose minLevel is above
// the party's average level are left out, and the rest are ordered: seeds whose stage fits
// the party's level first, then seeds with no stage, then other stages, each group in its
// original order. One-evening adventures (and seeds without the fields) are unchanged.
export const availableEncounterSeeds = (
  seeds: EncounterSeed[] | undefined,
  format: AdventureFormat | undefined,
  party: readonly { level?: number }[],
): EncounterSeed[] | undefined => {
  if (!seeds || format !== 'long_lived') {
    return seeds;
  }
  const level = partyAverageLevel(party.map(hero => hero.level));
  const fittingStage = stageForLevel(level);
  const rank = (seed: EncounterSeed): number => {
    if (seed.stage === fittingStage) {
      return 0;
    }
    return seed.stage ? 2 : 1;
  };
  return seeds
    .filter(seed => seed.minLevel === undefined || level >= seed.minLevel)
    .map((seed, index) => ({ seed, index }))
    .sort((a, b) => rank(a.seed) - rank(b.seed) || a.index - b.index)
    .map(({ seed }) => seed);
};
