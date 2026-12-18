import { z } from 'zod';
import { AI_HERO_ROLES, DEFAULT_AI_HERO_ROLE, HERO_PLAYED_BY, TEXT_LIMITS, partyKeepsFamilyHero } from '@dnd-fam-ftw/shared';
import type { AiHeroRole, Character, HeroPlayedBy, TemplateHero } from '../types.js';

// A campaign template's ready party (#160): who each hero is, checked with the hero form's
// limits, so a template never carries an impossible hero. Level, XP, traits, HP and items
// are never part of it: heroes start fresh in every adventure made from the template.

export const MAX_TEMPLATE_PARTY = 6;

const stat = z.number().int().min(1).max(5);

const templateHeroSchema = z.object({
  name: z.string().trim().min(1).max(TEXT_LIMITS.heroName),
  class: z.string().trim().min(1).max(TEXT_LIMITS.heroClass),
  species: z.string().trim().min(1).max(TEXT_LIMITS.heroSpecies),
  quirk: z.string().max(TEXT_LIMITS.heroQuirk),
  stats: z.object({ might: stat, magic: stat, mischief: stat }),
  gender: z.string().max(TEXT_LIMITS.heroGender).optional(),
  history: z.string().max(TEXT_LIMITS.heroHistory).optional(),
  avatarUrl: z.string().min(1).max(2_000).optional(),
  // AI heroes (#376). An unknown value drops only the AI marking, never the hero.
  playedBy: z.enum(HERO_PLAYED_BY as [HeroPlayedBy, ...HeroPlayedBy[]]).optional().catch(undefined),
  aiRole: z.enum(AI_HERO_ROLES as [AiHeroRole, ...AiHeroRole[]]).optional().catch(undefined),
});

// Who plays the hero, as the heroes table keeps it: an AI hero always has a role, and a
// family hero carries neither field.
const withPlayer = ({ playedBy, aiRole, ...hero }: z.infer<typeof templateHeroSchema>): TemplateHero =>
  playedBy === 'ai' ? { ...hero, playedBy: 'ai', aiRole: aiRole ?? DEFAULT_AI_HERO_ROLE } : hero;

// A party always keeps a family hero. One that has none (never saved that way, but
// stored JSON can be anything) loads with every hero played by the family.
const keepFamilyHero = (party: TemplateHero[]): TemplateHero[] =>
  partyKeepsFamilyHero(party) ? party : party.map(({ playedBy: _playedBy, aiRole: _aiRole, ...hero }) => hero);

// Heroes that pass the checks, in order, up to the limit. Anything else is dropped.
export const readTemplateParty = (value: unknown): TemplateHero[] => {
  if (!Array.isArray(value)) {
    return [];
  }
  return keepFamilyHero(value
    .flatMap(hero => {
      const parsed = templateHeroSchema.safeParse(hero);
      return parsed.success ? [withPlayer(parsed.data)] : [];
    })
    .slice(0, MAX_TEMPLATE_PARTY));
};

const clampStat = (value: number): number => Math.min(5, Math.max(1, Math.round(Number(value) || 1)));

// An adventure's heroes as a template party: only who they are, who plays them and their portrait.
export const partyFromHeroes = (heroes: Character[]): TemplateHero[] => readTemplateParty(heroes.map(hero => ({
  name: hero.name,
  class: hero.class,
  species: hero.species,
  quirk: hero.quirk ?? '',
  stats: { might: clampStat(hero.stats.might), magic: clampStat(hero.stats.magic), mischief: clampStat(hero.stats.mischief) },
  ...(hero.gender ? { gender: hero.gender } : {}),
  ...(hero.history ? { history: hero.history } : {}),
  ...(hero.avatarUrl ? { avatarUrl: hero.avatarUrl } : {}),
  ...(hero.playedBy === 'ai' ? { playedBy: 'ai', aiRole: hero.aiRole } : {}),
})));
