import { z } from 'zod';
import { MAX_HERO_LEVEL, MIN_HERO_LEVEL, partyAverageLevel } from '@dnd-fam-ftw/shared';
import type { AdventureFormat, EncounterSeed, EncounterStage, SkippedSeed, SkippedSeedReason } from '@dnd-fam-ftw/shared';

// Encounter seeds come from AI or player-written DM Prep JSON and are checked on every
// turn. One shape check, used where seeds are parsed and where stored seeds are read,
// so no consumer ever sees a seed without a name, enemies or areas list.

export const MAX_SEEDS = 4;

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

const skipReason = (issues: readonly { path: readonly PropertyKey[] }[]): { reason: SkippedSeedReason; field?: string } => {
  const path = issues[0]?.path ?? [];
  if (path[0] === 'name') {
    return { reason: 'no_name' };
  }
  if (path[0] === 'enemies' && (path.length === 1 || path[2] === 'name')) {
    return { reason: 'no_enemy' };
  }
  if (path[0] === 'enemies' && path[2] === 'role') {
    return { reason: 'bad_role' };
  }
  return { reason: 'invalid', ...(path.length > 0 && { field: path.map(String).join('.') }) };
};

const writtenName = (candidate: unknown): string | undefined => {
  const value = typeof candidate === 'object' && candidate !== null ? (candidate as { name?: unknown }).name : undefined;
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
};

// Every written seed checked: the usable ones (at most 4) and the ones left out, with why.
export const inspectEncounterSeeds = (raw: readonly unknown[]): { seeds: EncounterSeed[]; skipped: SkippedSeed[] } => {
  const seeds: EncounterSeed[] = [];
  const skipped: SkippedSeed[] = [];
  raw.forEach((candidate, index) => {
    const parsed = seedSchema.safeParse(candidate);
    const name = writtenName(candidate);
    if (!parsed.success) {
      skipped.push({ index, ...(name && { name }), ...skipReason(parsed.error.issues) });
    } else if (seeds.length >= MAX_SEEDS) {
      skipped.push({ index, name: parsed.data.name, reason: 'over_limit' });
    } else {
      seeds.push(parsed.data);
    }
  });
  return { seeds, skipped };
};

// Valid seeds (at most 4), dropping malformed ones; null when none are usable.
export const normalizeEncounterSeeds = (raw: unknown): EncounterSeed[] | null => {
  if (!Array.isArray(raw)) {
    return null;
  }
  const { seeds, skipped } = inspectEncounterSeeds(raw);
  const malformed = skipped.filter(seed => seed.reason !== 'over_limit').length;
  if (malformed > 0) {
    console.warn(`[EncounterSeeds] Dropped ${malformed} malformed seed(s)`);
  }
  return seeds.length > 0 ? seeds : null;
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
