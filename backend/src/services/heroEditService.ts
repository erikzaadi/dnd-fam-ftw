import { DEFAULT_AI_HERO_ROLE, isAiHero, maxHpForLevel, partyKeepsFamilyHero } from '@dnd-fam-ftw/shared';
import { createId } from '../lib/ids.js';
import { runBackground } from '../middleware/runBackground.js';
import { broadcastSessionChanged, broadcastUpdate } from '../realtime/sessionEvents.js';
import { characterRepository, type ImportedHeroProgress } from '../repositories/characterRepository.js';
import { sessionRepository } from '../repositories/sessionRepository.js';
import type { Character, SessionState } from '../types.js';
import { GameEngine } from './gameEngine.js';
import { getStartingMaxHp } from './characterHpService.js';
import { ensureHeroAppearance } from './heroAppearanceService.js';
import { ImageService } from './imageService.js';
import { applyGuardedSessionMutation, checkSessionMutation } from './sessionMutationService.js';
import { triggerPreviewRegen } from './sessionPreviewService.js';

type CharacterData = Pick<Character, 'name' | 'class' | 'species' | 'quirk' | 'stats' | 'gender' | 'pronunciation' | 'history' | 'playedBy' | 'aiRole'>;

// The fields a hero edit may change. Everything else on a hero is progression or play state.
const editableHeroFields = (data: CharacterData): Pick<Character, 'name' | 'class' | 'species' | 'quirk' | 'stats' | 'gender' | 'pronunciation' | 'history'> => ({
  name: data.name,
  class: data.class,
  species: data.species,
  quirk: data.quirk,
  stats: data.stats,
  ...(data.gender !== undefined ? { gender: data.gender } : {}),
  // An empty hint clears it.
  ...(data.pronunciation !== undefined ? { pronunciation: data.pronunciation || undefined } : {}),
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
  // Changes that never touch the portrait: who plays the hero, and how the name is said.
  const unpaintedChange = current.playedBy !== hero.playedBy || current.aiRole !== hero.aiRole || current.pronunciation !== hero.pronunciation;
  const party = session.party.map(member => member === current ? hero : member);
  if (!partyKeepsFamilyHero(party)) {
    return { ok: false, status: 409, body: NEEDS_FAMILY_HERO } as const;
  }

  const sessionId = session.id;
  // The website repaints on save, except when only the player or the name hint changed.
  const repainting = !session.savingsMode && !(same && unpaintedChange);
  if (skipUnchanged || (repainting && admitRepaint)) {
    const guard = checkSessionMutation(sessionId, expectedRevision);
    if (!guard.ok) {
      return guard;
    }
    if (skipUnchanged && same && !unpaintedChange) {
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
  if (session.savingsMode && !(same && unpaintedChange)) {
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

// A hero joining an adventure: starting HP for its class (and level, for an imported hero
// in a long-lived adventure), and an initials avatar while pictures are off.
export const newHero = (session: SessionState, characterData: CharacterData, progress: ImportedHeroProgress): Character => {
  const startingMaxHp = session.adventure?.format === 'long_lived'
    ? maxHpForLevel(getStartingMaxHp(characterData.class), progress.level)
    : getStartingMaxHp(characterData.class);
  return {
    id: createId(),
    hp: startingMaxHp,
    max_hp: startingMaxHp,
    status: 'active',
    inventory: [],
    avatarUrl: session.savingsMode ? ImageService.generateInitialsSvg(characterData.name, session.id) : undefined,
    ...characterData,
    ...heroPlayer(characterData),
    // Level, XP and traits never come from the client: a new hero starts fresh, an
    // imported hero keeps its source hero's progress and traits.
    level: progress.level,
    xp: progress.xp,
    traits: progress.traits,
    traitOffer: progress.traitOffer,
    // Server-written only: an imported hero keeps its look while species and class still match.
    appearance: progress.look && progress.look.species === characterData.species && progress.look.class === characterData.class
      ? progress.look.appearance
      : undefined,
  };
};

// The hero's portrait, painted in the background when the adventure has pictures on.
export const startAvatar = (character: Character, sessionId: string, namespaceId: string): void => {
  runBackground(`avatar-create char=${character.id} session=${sessionId}`, async () => {
    const result = await ImageService.generateAvatar(await ensureHeroAppearance(character), sessionId);
    characterRepository.updateAvatar(character.id, result.url, result.prompt, result.storageKey, result.storageProvider);
    broadcastUpdate(sessionId, 'image_ready', { target: 'character_avatar', characterId: character.id, imageUrl: result.url });
    triggerPreviewRegen(sessionId, namespaceId);
    broadcastSessionChanged(namespaceId, sessionId, 'updated');
  });
};

interface HeroAdd {
  session: SessionState;
  namespaceId: string;
  characterData: CharacterData;
  progress: ImportedHeroProgress;
  expectedRevision?: number;
  // Refuses a party already this big (MCP keeps create_adventure's limit).
  maxPartySize?: number;
  // Admits the portrait before anything is written, when pictures are automatic.
  admitPortrait?: () => { ok: true } | { ok: false; code: string; message: string };
}

// Adds a hero to an adventure (the website's Assemble Heroes and MCP add_hero): keeps one
// family hero, makes the hero active when nobody is, and paints a portrait in the
// background when pictures are automatic.
export const addHero = ({ session, namespaceId, characterData, progress, expectedRevision, maxPartySize, admitPortrait }: HeroAdd) => {
  if (maxPartySize !== undefined && session.party.length >= maxPartySize) {
    return { ok: false, status: 409, body: { error: 'party_full', message: `A party has at most ${maxPartySize} heroes.` } } as const;
  }
  const sessionId = session.id;
  const character = newHero(session, characterData, progress);
  const updated: SessionState = { ...session, party: [...session.party, character] };
  if (!partyKeepsFamilyHero(updated.party)) {
    return { ok: false, status: 409, body: NEEDS_FAMILY_HERO } as const;
  }
  if (!updated.activeCharacterId) {
    updated.activeCharacterId = character.id;
  }
  const painting = !session.savingsMode;
  if (painting && admitPortrait) {
    const guard = checkSessionMutation(sessionId, expectedRevision);
    if (!guard.ok) {
      return guard;
    }
    const admission = admitPortrait();
    if (!admission.ok) {
      return { ok: false, status: 429, body: { error: admission.code, message: admission.message } } as const;
    }
  }
  const mutation = applyGuardedSessionMutation(sessionId, expectedRevision, () => {
    sessionRepository.updateSessionSync(sessionId, updated);
  });
  if (!mutation.ok) {
    return mutation;
  }
  updated.revision = mutation.revision;
  broadcastUpdate(sessionId, 'party_update', { session: updated, revision: mutation.revision });
  broadcastSessionChanged(namespaceId, sessionId, 'updated');
  if (painting) {
    startAvatar(character, sessionId, namespaceId);
  }
  return { ...mutation, hero: character, painting };
};

interface HeroRemoval {
  session: SessionState;
  namespaceId: string;
  heroId: string;
  // The website sends none; MCP always sends one.
  expectedRevision?: number;
}

// Removes a hero from an adventure (the website's remove and MCP remove_hero). Keeps one
// family hero, and hands the turn on when the removed hero was up.
export const removeHero = async ({ session, namespaceId, heroId, expectedRevision }: HeroRemoval) => {
  const sessionId = session.id;
  const hero = session.party.find(c => c.id === heroId);
  if (!hero) {
    return { ok: false, status: 404, body: { error: 'not_found', message: 'Character not found' } } as const;
  }
  // Removing the last family hero would leave only AI heroes.
  if (!isAiHero(hero) && !partyKeepsFamilyHero(session.party.filter(c => c.id !== heroId))) {
    return { ok: false, status: 409, body: NEEDS_FAMILY_HERO } as const;
  }
  // Deleting the hero whose turn it is hands the turn to the next one, computed from the
  // party before the delete (or no one when nobody else can act).
  let handOff: string | null = null;
  if (session.activeCharacterId === heroId) {
    const next = GameEngine.getNextActiveCharacter(session.party, heroId);
    // Only downed heroes left: the first remaining one (the wipe rules take it from there).
    handOff = next !== heroId ? next : session.party.find(c => c.id !== heroId)?.id ?? '';
  }
  // With a hand-off, the revision check keeps it from acting on a party a turn just changed.
  const revisionCheck = expectedRevision ?? (handOff === null ? undefined : session.revision ?? 0);
  const mutation = applyGuardedSessionMutation(sessionId, revisionCheck, () => {
    characterRepository.deleteCharacter(heroId);
    if (handOff !== null) {
      sessionRepository.patchSessionSync(sessionId, { activeCharacterId: handOff });
    }
  });
  if (!mutation.ok) {
    return mutation;
  }
  const updated = await sessionRepository.getSession(sessionId);
  broadcastUpdate(sessionId, 'party_update', { session: updated ?? session, revision: mutation.revision });
  broadcastSessionChanged(namespaceId, sessionId, 'updated');
  triggerPreviewRegen(sessionId, namespaceId);
  return { ...mutation, hero, activeHeroId: updated?.activeCharacterId ?? null };
};
