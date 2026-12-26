import { DEFAULT_AI_HERO_ROLE } from '@dnd-fam-ftw/shared';
import type { AiHeroRole, HeroPlayedBy } from '@dnd-fam-ftw/shared';
import type { Character } from '../types';
import { apiFetch } from './api';

export const AI_ROLE_LABELS: Record<AiHeroRole, { label: string; description: string }> = {
  healer: { label: 'Healer', description: 'Keeps the family on their feet.' },
  tank: { label: 'Tank', description: 'Steps in front of danger.' },
  helper: { label: 'Helper', description: 'Sets up the family heroes.' },
};

export interface HeroPlayerValue {
  playedBy: HeroPlayedBy;
  aiRole: AiHeroRole;
}

/** The AI role that fits a hero preset: Light Keeper heals, Shield Bearer tanks,
 *  every other preset (or none) helps. */
export const aiRoleForPreset = (presetId?: string | null): AiHeroRole => {
  if (presetId === 'healer') {
    return 'healer';
  }
  if (presetId === 'tank') {
    return 'tank';
  }
  return DEFAULT_AI_HERO_ROLE;
};

/** Who plays a hero, as the picker shows it: a family hero still carries the role
 *  the picker would offer if the family switched it. */
export const heroPlayerValue = (hero?: { playedBy?: HeroPlayedBy; aiRole?: AiHeroRole } | null): HeroPlayerValue => ({
  playedBy: hero?.playedBy === 'ai' ? 'ai' : 'family',
  aiRole: hero?.aiRole ?? DEFAULT_AI_HERO_ROLE,
});

const FALLBACK_ERROR = 'Could not change who plays this hero. Please try again.';

/** The server's message for a refused hero save, or a plain fallback. */
export const heroSaveError = async (res: Response): Promise<string> => {
  try {
    const data = await res.json() as { message?: unknown };
    return typeof data.message === 'string' && data.message ? data.message : FALLBACK_ERROR;
  } catch {
    return FALLBACK_ERROR;
  }
};

/** Switch who plays a hero, keeping everything else as it is. Resolves to the
 *  server's error message, or null when the switch was saved. */
export const changeHeroPlayer = async (sessionId: string, hero: Character, value: HeroPlayerValue): Promise<string | null> => {
  const characterData = {
    name: hero.name,
    class: hero.class,
    species: hero.species,
    quirk: hero.quirk,
    stats: hero.stats,
    ...(hero.gender !== undefined ? { gender: hero.gender } : {}),
    playedBy: value.playedBy,
    ...(value.playedBy === 'ai' ? { aiRole: value.aiRole } : {}),
  };
  try {
    const res = await apiFetch(`/character/${hero.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId, characterData }),
    });
    return res.ok ? null : heroSaveError(res);
  } catch {
    return FALLBACK_ERROR;
  }
};
