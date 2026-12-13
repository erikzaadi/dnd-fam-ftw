import { z } from 'zod';
import { MAX_HERO_LEVEL, MIN_HERO_LEVEL } from '@dnd-fam-ftw/shared';
import type { Character, HeroTrait, HeroTraitOffer } from '../types.js';

// Row mapping for the characters.traits and characters.trait_offer JSON columns.
// Unreadable values load as none, so a bad row never breaks the adventure.

const traitSchema = z.object({
  name: z.string().trim().min(1),
  description: z.string().default(''),
  support: z.boolean().optional(),
  level: z.number().int().min(MIN_HERO_LEVEL).max(MAX_HERO_LEVEL).optional(),
}) satisfies z.ZodType<HeroTrait, unknown>;

const offerSchema = z.object({
  level: z.number().int().min(MIN_HERO_LEVEL).max(MAX_HERO_LEVEL),
  options: z.array(traitSchema).min(1),
}) satisfies z.ZodType<HeroTraitOffer, unknown>;

const parseJson = (raw: string | null | undefined): unknown => {
  if (!raw) {
    return undefined;
  }
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
};

export type HeroTraitRow = { traits: string | null; trait_offer: string | null };

export const readHeroTraits = (row: Partial<HeroTraitRow>): Pick<Character, 'traits' | 'traitOffer'> => {
  const rawTraits = parseJson(row.traits);
  const traits = Array.isArray(rawTraits)
    ? rawTraits.flatMap(candidate => {
      const parsed = traitSchema.safeParse(candidate);
      return parsed.success ? [parsed.data] : [];
    })
    : [];
  const offer = offerSchema.safeParse(parseJson(row.trait_offer));
  return {
    ...(traits.length > 0 && { traits }),
    ...(offer.success && { traitOffer: offer.data }),
  };
};

export const writeHeroTraits = (char: Pick<Character, 'traits' | 'traitOffer'>): HeroTraitRow => ({
  traits: char.traits && char.traits.length > 0 ? JSON.stringify(char.traits) : null,
  trait_offer: char.traitOffer ? JSON.stringify(char.traitOffer) : null,
});
