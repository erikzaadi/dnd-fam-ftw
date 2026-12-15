import type { EncounterSeed } from '../types.js';
import { runBackground } from '../middleware/runBackground.js';
import { sessionRepository } from '../repositories/sessionRepository.js';
import { ENCOUNTER_SEEDS_MARKER, StorySummaryService, parseEncounterSeeds } from './storySummaryService.js';

// DM Prep written by a player (create, or an edit on the home screen) gets the same split
// as an AI-written brief: the prose is stored as dmPrep and a trailing ENCOUNTER_SEEDS:
// block as dmPrepEncounters. Only the explicit marker counts, so a code block in someone's
// notes is never taken for seeds.

export type HandWrittenDmPrep = {
  // The text to store as dmPrep: the prose without the seed block, or the whole text
  // when there is no block or it can't be read.
  dmPrep: string;
  // Seeds read from the block; null when there is none or it can't be read.
  seeds: EncounterSeed[] | null;
};

// Pictures are made by the game, never taken from the text a player wrote.
export const seedsWithoutPictures = (seeds: EncounterSeed[]): EncounterSeed[] => seeds.map(seed => ({
  ...seed,
  enemies: seed.enemies.map(({ avatarUrl: _avatarUrl, ...enemy }) => enemy),
  areas: seed.areas.map(({ imageUrl: _imageUrl, ...area }) => area),
}));

export const splitHandWrittenDmPrep = (text: string): HandWrittenDmPrep => {
  if (!text.includes(ENCOUNTER_SEEDS_MARKER)) {
    return { dmPrep: text, seeds: null };
  }
  const { brief, seeds } = parseEncounterSeeds(text);
  if (!seeds) {
    console.warn('[DmPrep] Hand-written ENCOUNTER_SEEDS block could not be read; keeping the whole text as prose');
    return { dmPrep: text, seeds: null };
  }
  return { dmPrep: brief, seeds: seedsWithoutPictures(seeds) };
};

// The inverse of the split: prose plus a trailing ENCOUNTER_SEEDS block, the text a
// player (or an assistant) hands back to create or edit an adventure.
export const joinDmPrep = (brief: string, seeds: EncounterSeed[] | null | undefined): string => {
  const prose = brief.trim();
  if (!seeds?.length) {
    return prose;
  }
  const block = `${ENCOUNTER_SEEDS_MARKER}\n${JSON.stringify(seeds, null, 2)}`;
  return prose ? `${prose}\n\n${block}` : block;
};

// Enemies and areas that keep their name keep the picture they already had, so editing
// a seed's wording doesn't pay for its pictures again.
export const carryOverSeedPictures = (seeds: EncounterSeed[], previous: EncounterSeed[] | undefined | null): EncounterSeed[] => {
  if (!previous?.length) {
    return seeds;
  }
  const avatars = new Map<string, string>();
  const areaImages = new Map<string, string>();
  for (const seed of previous) {
    for (const enemy of seed.enemies) {
      if (enemy.avatarUrl) {
        avatars.set(enemy.name.toLowerCase(), enemy.avatarUrl);
      }
    }
    for (const area of seed.areas) {
      if (area.imageUrl) {
        areaImages.set(area.label.toLowerCase(), area.imageUrl);
      }
    }
  }
  return seeds.map(seed => ({
    ...seed,
    enemies: seed.enemies.map(enemy => {
      const avatarUrl = avatars.get(enemy.name.toLowerCase());
      return avatarUrl ? { ...enemy, avatarUrl } : enemy;
    }),
    areas: seed.areas.map(area => {
      const imageUrl = areaImages.get(area.label.toLowerCase());
      return imageUrl ? { ...area, imageUrl } : area;
    }),
  }));
};

const seedNames = (seeds: EncounterSeed[] | undefined | null): string =>
  JSON.stringify((seeds ?? []).map(seed => [seed.name, seed.enemies.map(enemy => enemy.name), seed.areas.map(area => area.label)]));

const needsPictures = (seeds: EncounterSeed[]): boolean =>
  seeds.some(seed => seed.enemies.some(enemy => !enemy.avatarUrl) || seed.areas.some(area => !area.imageUrl));

// Makes the missing enemy and area pictures for stored hand-written seeds, as the AI path
// does (skipped for adventures without pictures). A newer edit of the seeds wins.
export const generateHandWrittenSeedPictures = (sessionId: string, seeds: EncounterSeed[]): void => {
  if (!needsPictures(seeds)) {
    return;
  }
  runBackground(`dm-prep-seed-media session=${sessionId}`, async () => {
    const withMedia = await StorySummaryService.generateSeedMedia(seeds, sessionId, { keepExisting: true });
    if (!withMedia || withMedia === seeds) {
      return;
    }
    const current = await sessionRepository.getSession(sessionId);
    if (!current || seedNames(current.dmPrepEncounters) !== seedNames(seeds)) {
      return;
    }
    await sessionRepository.patchSession(sessionId, { dmPrepEncounters: withMedia });
    console.log(`[DmPrep] Pictures stored for ${withMedia.length} hand-written encounter seed(s) session=${sessionId}`);
  });
};
