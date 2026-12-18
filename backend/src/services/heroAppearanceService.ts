import { generateHeroAppearance, type HeroLookFields } from '../providers/ai/images/heroAppearanceProvider.js';
import { characterRepository } from '../repositories/characterRepository.js';

// One fixed look per hero: written once with the preview model the first time the hero
// is drawn, then kept, so the portrait and every scene picture show the same hero.
// Callers are picture paths that are already admitted; the call is recorded like the brief.

type DrawnHero = HeroLookFields & { id: string; appearance?: string };

const inFlight = new Map<string, Promise<string | null>>();

const writeLook = async (hero: DrawnHero): Promise<string | null> => {
  const written = await generateHeroAppearance(hero);
  return written ? characterRepository.setAppearanceIfMissing(hero.id, written) ?? written : null;
};

export const ensureHeroAppearance = async <T extends DrawnHero>(hero: T): Promise<T> => {
  if (hero.appearance) {
    return hero;
  }
  let pending = inFlight.get(hero.id);
  if (!pending) {
    pending = writeLook(hero).finally(() => inFlight.delete(hero.id));
    inFlight.set(hero.id, pending);
  }
  const appearance = await pending;
  return appearance ? { ...hero, appearance } : hero;
};

export const ensurePartyAppearances = <T extends DrawnHero>(party: T[]): Promise<T[]> =>
  Promise.all(party.map(ensureHeroAppearance));
