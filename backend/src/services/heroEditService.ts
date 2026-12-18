import { DEFAULT_AI_HERO_ROLE, partyKeepsFamilyHero } from '@dnd-fam-ftw/shared';
import { runBackground } from '../middleware/runBackground.js';
import { broadcastSessionChanged, broadcastUpdate } from '../realtime/sessionEvents.js';
import { characterRepository } from '../repositories/characterRepository.js';
import { sessionRepository } from '../repositories/sessionRepository.js';
import type { Character, SessionState } from '../types.js';
import { ensureHeroAppearance } from './heroAppearanceService.js';
import { ImageService } from './imageService.js';
import { applyGuardedSessionMutation, checkSessionMutation } from './sessionMutationService.js';
import { triggerPreviewRegen } from './sessionPreviewService.js';

type CharacterData = Pick<Character, 'name' | 'class' | 'species' | 'quirk' | 'stats' | 'gender' | 'history' | 'playedBy' | 'aiRole'>;

// The fields a hero edit may change. Everything else on a hero is progression or play state.
const editableHeroFields = (data: CharacterData): Pick<Character, 'name' | 'class' | 'species' | 'quirk' | 'stats' | 'gender' | 'history'> => ({
  name: data.name,
  class: data.class,
  species: data.species,
  quirk: data.quirk,
  stats: data.stats,
  ...(data.gender !== undefined ? { gender: data.gender } : {}),
  ...(data.history !== undefined ? { history: data.history } : {}),
});

// Who plays the hero after this create or edit: the request's choice, else the hero's
// current one, else the family. An AI hero always has a role; a family hero has none.
export const heroPlayer = (data: CharacterData, current?: Pick<Character, 'playedBy' | 'aiRole'>): Pick<Character, 'playedBy' | 'aiRole'> => {
  const playedBy = data.playedBy ?? current?.playedBy ?? 'family';
  if (playedBy !== 'ai') {
    return { playedBy: undefined, aiRole: undefined };
  }
  return { playedBy: 'ai', aiRole: data.aiRole ?? current?.aiRole ?? DEFAULT_AI_HERO_ROLE };
};

export const NEEDS_FAMILY_HERO = {
  error: 'needs_family_hero',
  message: 'A party needs at least one hero the family plays. Keep one hero as a family hero.',
} as const;

const sameEditableFields = (before: Character, after: Character): boolean => {
  const pick = (hero: Character) => JSON.stringify([hero.name, hero.class, hero.species, hero.quirk, hero.stats.might, hero.stats.magic, hero.stats.mischief, hero.gender ?? '', hero.history ?? '']);
  return pick(before) === pick(after);
};

interface HeroEdit {
  session: SessionState;
  namespaceId: string;
  heroId: string;
  characterData: CharacterData;
  expectedRevision?: number;
  skipUnchanged?: boolean;
  admitRepaint?: () => { ok: true } | { ok: false; code: string; message: string };
}

export const editHero = ({ session, namespaceId, heroId, characterData, expectedRevision, skipUnchanged, admitRepaint }: HeroEdit) => {
  const current = session.party.find(hero => hero.id === heroId);
  if (!current) {
    return { ok: false, status: 404, body: { error: 'not_found', message: 'Character not found' } } as const;
  }
  const hero = { ...current, ...editableHeroFields(characterData), ...heroPlayer(characterData, current) };
  const same = sameEditableFields(current, hero);
  const playerChanged = current.playedBy !== hero.playedBy || current.aiRole !== hero.aiRole;
  const party = session.party.map(member => member === current ? hero : member);
  if (!partyKeepsFamilyHero(party)) {
    return { ok: false, status: 409, body: NEEDS_FAMILY_HERO } as const;
  }

  const sessionId = session.id;
  // The website repaints on save, except when only the player changed.
  const repainting = !session.savingsMode && !(same && playerChanged);
  if (skipUnchanged || (repainting && admitRepaint)) {
    const guard = checkSessionMutation(sessionId, expectedRevision);
    if (!guard.ok) {
      return guard;
    }
    if (skipUnchanged && same && !playerChanged) {
      return { ...guard, hero: current, repainting: false };
    }
  }
  if (repainting && admitRepaint) {
    const admission = admitRepaint();
    if (!admission.ok) {
      return { ok: false, status: 429, body: { error: admission.code, message: admission.message } } as const;
    }
  }
  const lookChanged = (['species', 'class', 'gender', 'quirk'] as const).some(field => current[field] !== hero[field]);
  if (lookChanged) {
    hero.appearance = undefined;
  }
  if (session.savingsMode && !(same && playerChanged)) {
    hero.avatarUrl = ImageService.generateInitialsSvg(hero.name, sessionId);
  }
  const updated = { ...session, party };
  const mutation = applyGuardedSessionMutation(sessionId, expectedRevision, () => {
    sessionRepository.updateSessionSync(sessionId, updated);
    if (lookChanged) {
      characterRepository.clearAppearance(heroId);
    }
  });
  if (!mutation.ok) {
    return mutation;
  }
  updated.revision = mutation.revision;
  broadcastUpdate(sessionId, 'party_update', { session: updated, revision: mutation.revision });
  broadcastSessionChanged(namespaceId, sessionId, 'updated');

  if (repainting) {
    runBackground(`avatar-update char=${heroId} session=${sessionId}`, async () => {
      const result = await ImageService.generateAvatar(await ensureHeroAppearance(hero), sessionId);
      characterRepository.updateAvatar(heroId, result.url, result.prompt, result.storageKey, result.storageProvider);
      broadcastUpdate(sessionId, 'image_ready', { target: 'character_avatar', characterId: heroId, imageUrl: result.url });
      triggerPreviewRegen(sessionId, namespaceId);
      broadcastSessionChanged(namespaceId, sessionId, 'updated');
    });
  }
  return { ...mutation, hero, repainting };
};
