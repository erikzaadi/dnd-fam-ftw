import { Router } from 'express';
import { z } from 'zod';
import { AI_HERO_ROLES, DEFAULT_AI_HERO_ROLE, GENERATED_PARTY_DEFAULT, GENERATED_PARTY_MAX, GENERATED_PARTY_MIN, HERO_PLAYED_BY, TEXT_LIMITS, isAiHero, maxHpForLevel, partyKeepsFamilyHero, type AiHeroRole, type GeneratedPartyResponse, type HeroPlayedBy } from '@dnd-fam-ftw/shared';
import { createId } from '../lib/ids.js';
import { summarizeHeroHistory } from '../services/playerSummaryService.js';
import { broadcastSessionChanged, broadcastUpdate } from '../realtime/sessionEvents.js';
import { ImageService } from '../services/imageService.js';
import { ensureHeroAppearance } from '../services/heroAppearanceService.js';
import { characterRepository, type ImportedHeroProgress } from '../repositories/characterRepository.js';
import { turnHistoryRepository } from '../repositories/turnHistoryRepository.js';
import { getStartingMaxHp } from '../services/characterHpService.js';
import { triggerPreviewRegen } from '../services/sessionPreviewService.js';
import type { Character } from '../types.js';
import { parseBody } from './routeValidation.js';
import { registerSessionIdParam } from '../middleware/sessionParam.js';
import { runBackground } from '../middleware/runBackground.js';
import { sessionRepository } from '../repositories/sessionRepository.js';
import { GameEngine } from '../services/gameEngine.js';
import { applyGuardedSessionMutation } from '../services/sessionMutationService.js';
import { requirePaidWork, respondIfPaidWorkRefused } from '../middleware/usageAdmission.js';
import { afterTraitPick, pickTrait } from '../services/heroTraitOfferService.js';
import { pickRandomPartyArchetypes } from '../data/instantStartArchetypes.js';
import type { SessionState } from '../types.js';

const characterDataSchema = z.object({
  name: z.string().min(1).max(TEXT_LIMITS.heroName),
  class: z.string().min(1).max(TEXT_LIMITS.heroClass),
  species: z.string().min(1).max(TEXT_LIMITS.heroSpecies),
  quirk: z.string().max(TEXT_LIMITS.heroQuirk),
  stats: z.object({
    might: z.number().int().min(1).max(5),
    magic: z.number().int().min(1).max(5),
    mischief: z.number().int().min(1).max(5),
  }),
  gender: z.string().max(TEXT_LIMITS.heroGender).optional(),
  history: z.string().max(TEXT_LIMITS.heroHistory).optional(),
  // AI heroes (#376). Missing keeps the hero as it is (a new hero: the family).
  playedBy: z.enum(HERO_PLAYED_BY as [HeroPlayedBy, ...HeroPlayedBy[]]).optional(),
  aiRole: z.enum(AI_HERO_ROLES as [AiHeroRole, ...AiHeroRole[]]).optional(),
}).passthrough();

type CharacterData = z.infer<typeof characterDataSchema>;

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
const heroPlayer = (data: CharacterData, current?: Pick<Character, 'playedBy' | 'aiRole'>): Pick<Character, 'playedBy' | 'aiRole'> => {
  const playedBy = data.playedBy ?? current?.playedBy ?? 'family';
  if (playedBy !== 'ai') {
    return { playedBy: undefined, aiRole: undefined };
  }
  return { playedBy: 'ai', aiRole: data.aiRole ?? current?.aiRole ?? DEFAULT_AI_HERO_ROLE };
};

const NEEDS_FAMILY_HERO = {
  error: 'needs_family_hero',
  message: 'A party needs at least one hero the family plays. Keep one hero as a family hero.',
} as const;

const sameEditableFields = (before: Character, after: Character): boolean => {
  const pick = (hero: Character) => JSON.stringify([hero.name, hero.class, hero.species, hero.quirk, hero.stats.might, hero.stats.magic, hero.stats.mischief, hero.gender ?? '', hero.history ?? '']);
  return pick(before) === pick(after);
};

const characterBodySchema = z.object({
  sessionId: z.string().min(1),
  characterData: characterDataSchema,
  // Importing a hero: level and XP are copied from this hero (same realm only).
  sourceCharacterId: z.string().min(1).optional(),
});

const createPartyBodySchema = z.object({
  sessionId: z.string().min(1),
  heroes: z.array(characterDataSchema).min(GENERATED_PARTY_MIN).max(GENERATED_PARTY_MAX),
});

const generatedPartyQuerySchema = z.object({
  size: z.coerce.number().int().min(GENERATED_PARTY_MIN).max(GENERATED_PARTY_MAX).default(GENERATED_PARTY_DEFAULT),
});

// A hero joining an adventure: starting HP for its class (and level, for an imported hero
// in a long-lived adventure), and an initials avatar while pictures are off.
const newHero = (session: SessionState, sessionId: string, characterData: CharacterData, progress: ImportedHeroProgress): Character => {
  const startingMaxHp = session.adventure?.format === 'long_lived'
    ? maxHpForLevel(getStartingMaxHp(characterData.class), progress.level)
    : getStartingMaxHp(characterData.class);
  return {
    id: createId(),
    hp: startingMaxHp,
    max_hp: startingMaxHp,
    status: 'active',
    inventory: [],
    avatarUrl: session.savingsMode ? ImageService.generateInitialsSvg(characterData.name, sessionId) : undefined,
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
const startAvatar = (character: Character, characterData: CharacterData, sessionId: string, namespaceId: string): void => {
  runBackground(`avatar-create char=${character.id} session=${sessionId}`, async () => {
    const result = await ImageService.generateAvatar(await ensureHeroAppearance(character), sessionId);
    characterRepository.updateAvatar(character.id, result.url, result.prompt, result.storageKey, result.storageProvider);
    broadcastUpdate(sessionId, 'image_ready', { target: 'character_avatar', characterId: character.id, imageUrl: result.url });
    triggerPreviewRegen(sessionId, namespaceId);
    broadcastSessionChanged(namespaceId, sessionId, 'updated');
  });
};

const pickTraitBodySchema = z.object({
  traitName: z.string().min(1).max(100),
});

export const createCharacterRouter = () => {
  const router = Router();
  registerSessionIdParam(router, 'sessionId');

  router.get('/characters/all', async (req, res) => {
    const characters = await characterRepository.listAllCharacters(req.namespaceId);
    const sessions = await sessionRepository.listSessions(req.namespaceId);
    const sessionMap = new Map(sessions.map(s => [s.id, s.displayName]));

    const enhancedCharacters = await Promise.all(characters.map(async (char) => {
      const sessionId = await characterRepository.getSessionIdForCharacter(char.id);
      return { ...char, sessionName: sessionId ? sessionMap.get(sessionId) : 'Unknown' };
    }));
    res.json(enhancedCharacters);
  });

  router.post('/character/create', requirePaidWork('website'), async (req, res) => {
    const body = parseBody(req, res, characterBodySchema);
    if (!body) {
      return;
    }
    const { sessionId, characterData, sourceCharacterId } = body;
    const sessionNamespace = sessionRepository.getSessionNamespaceId(sessionId);
    if (!sessionNamespace || sessionNamespace !== req.namespaceId) {
      res.status(404).json({ error: 'Session not found' });
      return;
    }
    const progress: ImportedHeroProgress | null = sourceCharacterId
      ? characterRepository.getHeroProgressInNamespace(sourceCharacterId, req.namespaceId)
      : { level: 1, xp: 0 };
    if (!progress) {
      res.status(404).json({ error: 'Source hero not found' });
      return;
    }
    const session = await sessionRepository.getSession(sessionId);
    if (!session) {
      res.status(404).json({ error: 'Session not found' });
      return;
    }

    const character = newHero(session, sessionId, characterData, progress);
    session.party.push(character);
    if (!partyKeepsFamilyHero(session.party)) {
      res.status(409).json(NEEDS_FAMILY_HERO);
      return;
    }
    if (!session.activeCharacterId) {
      session.activeCharacterId = character.id;
    }
    const mutation = applyGuardedSessionMutation(sessionId, undefined, () => {
      sessionRepository.updateSessionSync(sessionId, session);
    });
    if (!mutation.ok) {
      res.status(mutation.status).json(mutation.body);
      return;
    }
    session.revision = mutation.revision;
    broadcastUpdate(sessionId, 'party_update', { session, revision: mutation.revision });
    broadcastSessionChanged(req.namespaceId, sessionId, 'updated');
    res.json(character);

    if (!session.savingsMode) {
      startAvatar(character, characterData, sessionId, req.namespaceId);
    }
  });

  // The wizard's "Generate heroes for me" preview: a balanced party from Quick Start's
  // hero lists. No AI call and nothing stored; the heroes come back on create-party.
  router.get('/characters/generated-party', (req, res) => {
    const query = generatedPartyQuerySchema.safeParse(req.query);
    if (!query.success) {
      res.status(400).json({ error: 'invalid_size', message: `Pick ${GENERATED_PARTY_MIN} to ${GENERATED_PARTY_MAX} heroes.` });
      return;
    }
    const heroes = pickRandomPartyArchetypes(query.data.size)
      .map(({ name, class: heroClass, species, quirk, stats }) => ({ name, class: heroClass, species, quirk, stats }));
    const body: GeneratedPartyResponse = { heroes };
    res.json(body);
  });

  // Adds the previewed party to a new adventure, each hero as /character/create adds one.
  router.post('/character/create-party', requirePaidWork('website'), async (req, res) => {
    const body = parseBody(req, res, createPartyBodySchema);
    if (!body) {
      return;
    }
    const { sessionId, heroes } = body;
    const sessionNamespace = sessionRepository.getSessionNamespaceId(sessionId);
    if (!sessionNamespace || sessionNamespace !== req.namespaceId) {
      res.status(404).json({ error: 'Session not found' });
      return;
    }
    const session = await sessionRepository.getSession(sessionId);
    if (!session) {
      res.status(404).json({ error: 'Session not found' });
      return;
    }
    const created = heroes.map(characterData => ({ characterData, character: newHero(session, sessionId, characterData, { level: 1, xp: 0 }) }));
    session.party.push(...created.map(entry => entry.character));
    if (!partyKeepsFamilyHero(session.party)) {
      res.status(409).json(NEEDS_FAMILY_HERO);
      return;
    }
    if (!session.activeCharacterId) {
      session.activeCharacterId = created[0].character.id;
    }
    const mutation = applyGuardedSessionMutation(sessionId, undefined, () => {
      sessionRepository.updateSessionSync(sessionId, session);
    });
    if (!mutation.ok) {
      res.status(mutation.status).json(mutation.body);
      return;
    }
    session.revision = mutation.revision;
    broadcastUpdate(sessionId, 'party_update', { session, revision: mutation.revision });
    broadcastSessionChanged(req.namespaceId, sessionId, 'updated');
    res.json({ party: created.map(entry => entry.character) });

    if (!session.savingsMode) {
      for (const { character, characterData } of created) {
        startAvatar(character, characterData, sessionId, req.namespaceId);
      }
    }
  });

  router.put('/character/:charId', async (req, res) => {
    const body = parseBody(req, res, characterBodySchema);
    if (!body) {
      return;
    }
    const { sessionId, characterData } = body;
    const charId = req.params.charId as string;
    const sessionNamespace = sessionRepository.getSessionNamespaceId(sessionId);
    if (!sessionNamespace || sessionNamespace !== req.namespaceId) {
      res.status(404).json({ error: 'Session not found' });
      return;
    }
    const session = await sessionRepository.getSession(sessionId);
    if (!session) {
      res.status(404).json({ error: 'Session not found' });
      return;
    }

    const charIndex = session.party.findIndex(c => c.id === charId);
    if (charIndex === -1) {
      res.status(404).json({ error: 'Character not found' });
      return;
    }

    // An edit changes only who the hero is. Level, XP, HP, traits, trait offers,
    // inventory and status change only through play, so extra fields are ignored.
    // The existing avatar stays during the transition; a new one arrives via image_ready SSE.
    const current = session.party[charIndex];
    const updatedChar: Character = {
      ...current,
      ...editableHeroFields(characterData),
      ...heroPlayer(characterData, current),
    };
    // A changed look means a new appearance line, written when the hero is next drawn.
    const lookChanged = (['species', 'class', 'gender', 'quirk'] as const).some(field => current[field] !== updatedChar[field]);
    if (lookChanged) {
      updatedChar.appearance = undefined;
    }

    // An edit that only switches who plays the hero keeps its portrait. Any other save,
    // even one that changes nothing, paints it again as before.
    const onlySwitchedPlayer = sameEditableFields(current, updatedChar)
      && (current.playedBy !== updatedChar.playedBy || current.aiRole !== updatedChar.aiRole);

    if (session.savingsMode && !onlySwitchedPlayer) {
      updatedChar.avatarUrl = ImageService.generateInitialsSvg(characterData.name, sessionId);
    }

    session.party[charIndex] = updatedChar;
    if (!partyKeepsFamilyHero(session.party)) {
      res.status(409).json(NEEDS_FAMILY_HERO);
      return;
    }
    const mutation = applyGuardedSessionMutation(sessionId, undefined, () => {
      sessionRepository.updateSessionSync(sessionId, session);
      if (lookChanged) {
        characterRepository.clearAppearance(charId);
      }
    });
    if (!mutation.ok) {
      res.status(mutation.status).json(mutation.body);
      return;
    }
    session.revision = mutation.revision;
    broadcastUpdate(sessionId, 'party_update', { session, revision: mutation.revision });
    broadcastSessionChanged(req.namespaceId, sessionId, 'updated');
    res.json(updatedChar);

    if (!session.savingsMode && !onlySwitchedPlayer) {
      const capturedCharId = charId;
      const capturedNamespaceId = req.namespaceId;
      runBackground(`avatar-update char=${capturedCharId} session=${sessionId}`, async () => {
        const result = await ImageService.generateAvatar(await ensureHeroAppearance(updatedChar), sessionId);
        characterRepository.updateAvatar(capturedCharId, result.url, result.prompt, result.storageKey, result.storageProvider);
        broadcastUpdate(sessionId, 'image_ready', { target: 'character_avatar', characterId: capturedCharId, imageUrl: result.url });
        triggerPreviewRegen(sessionId, capturedNamespaceId);
        broadcastSessionChanged(capturedNamespaceId, sessionId, 'updated');
      });
    }
  });

  router.get('/character/:charId/history-summary', async (req, res) => {
    const charId = req.params.charId as string;
    const turns = turnHistoryRepository.getCharacterTurnHistory(charId);
    if (turns.length === 0) {
      res.json({ summary: null });
      return;
    }
    // After the free answer: a hero with no turns is never refused.
    if (respondIfPaidWorkRefused('history_summary', req, res)) {
      return;
    }
    const session = await sessionRepository.listSessions(req.namespaceId);
    const sessionWithChar = session.find(s => s.party.some(p => p.id === charId));
    res.json({ summary: await summarizeHeroHistory(turns, sessionWithChar?.displayName) });
  });

  // Picks one trait from a hero's pending offer (long-lived adventures).
  router.post('/session/:sessionId/character/:charId/trait', (req, res) => {
    const body = parseBody(req, res, pickTraitBodySchema);
    if (!body) {
      return;
    }
    const sessionId = req.params.sessionId as string;
    const result = pickTrait(req.session!, req.params.charId as string, body.traitName);
    if (!result.ok) {
      res.status(result.status).json(result.body);
      return;
    }
    broadcastSessionChanged(req.namespaceId, sessionId, 'updated');
    res.json({ success: true, revision: result.revision });
    runBackground(`trait-pick session=${sessionId}`, () => afterTraitPick(sessionId));
  });

  router.delete('/session/:sessionId/character/:charId', async (req, res) => {
    const { sessionId, charId } = req.params;
    const session = req.session!;

    const hero = session.party.find(c => c.id === charId);
    if (!hero) {
      res.status(404).json({ error: 'Character not found' });
      return;
    }
    // Removing the last family hero would leave only AI heroes.
    if (!isAiHero(hero) && !partyKeepsFamilyHero(session.party.filter(c => c.id !== charId))) {
      res.status(409).json(NEEDS_FAMILY_HERO);
      return;
    }
    // Deleting the hero whose turn it is hands the turn to the next one, computed from the
    // party before the delete (or no one when nobody else can act).
    let handOff: string | null = null;
    if (session.activeCharacterId === charId) {
      const next = GameEngine.getNextActiveCharacter(session.party, charId as string);
      // Only downed heroes left: the first remaining one (the wipe rules take it from there).
      handOff = next !== charId ? next : session.party.find(c => c.id !== charId)?.id ?? '';
    }
    // With a hand-off, the revision check keeps it from acting on a party a turn just changed.
    const mutation = applyGuardedSessionMutation(sessionId as string, handOff === null ? undefined : session.revision ?? 0, () => {
      characterRepository.deleteCharacter(charId as string);
      if (handOff !== null) {
        sessionRepository.patchSessionSync(sessionId as string, { activeCharacterId: handOff });
      }
    });
    if (!mutation.ok) {
      res.status(mutation.status).json(mutation.body);
      return;
    }
    const updated = await sessionRepository.getSession(sessionId as string);
    broadcastUpdate(sessionId as string, 'party_update', { session: updated ?? session, revision: mutation.revision });
    broadcastSessionChanged(req.namespaceId, sessionId as string, 'updated');
    triggerPreviewRegen(sessionId as string, req.namespaceId);
    res.json({ success: true });
  });

  return router;
};
