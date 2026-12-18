import { Router } from 'express';
import { z } from 'zod';
import { AI_HERO_ROLES, DEFAULT_AI_HERO_ROLE, GENERATED_PARTY_DEFAULT, GENERATED_PARTY_MAX, GENERATED_PARTY_MAX_AI, GENERATED_PARTY_MIN, HERO_PLAYED_BY, TEXT_LIMITS, isAiHero, maxHpForLevel, partyKeepsFamilyHero, type AiHeroRole, type GeneratedPartyResponse, type HeroPlayedBy } from '@dnd-fam-ftw/shared';
import { editHero, heroPlayer, NEEDS_FAMILY_HERO } from '../services/heroEditService.js';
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
import { pickAiHeroArchetype, pickRandomPartyArchetypes } from '../data/instantStartArchetypes.js';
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

const characterBodySchema = z.object({
  sessionId: z.string().min(1),
  characterData: characterDataSchema,
  // Importing a hero: level and XP are copied from this hero (same realm only).
  sourceCharacterId: z.string().min(1).optional(),
});

// Up to the rolled party's size in family heroes, plus the wizard's one AI hero (#376).
const createPartyBodySchema = z.object({
  sessionId: z.string().min(1),
  heroes: z.array(characterDataSchema)
    .min(GENERATED_PARTY_MIN)
    .max(GENERATED_PARTY_MAX + GENERATED_PARTY_MAX_AI)
    .refine(heroes => heroes.filter(hero => hero.playedBy !== 'ai').length <= GENERATED_PARTY_MAX, { message: `At most ${GENERATED_PARTY_MAX} family heroes.` })
    // A party of only AI heroes is the one-family-hero rule's case: the route answers it with 409.
    .refine(heroes => heroes.every(hero => hero.playedBy === 'ai') || heroes.filter(hero => hero.playedBy === 'ai').length <= GENERATED_PARTY_MAX_AI, { message: `At most ${GENERATED_PARTY_MAX_AI} AI hero.` }),
});

const generatedPartyQuerySchema = z.object({
  size: z.coerce.number().int().min(GENERATED_PARTY_MIN).max(GENERATED_PARTY_MAX).default(GENERATED_PARTY_DEFAULT),
  aiRole: z.enum(AI_HERO_ROLES as [AiHeroRole, ...AiHeroRole[]]).optional(),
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
      if (query.error.issues.some(issue => issue.path[0] === 'aiRole')) {
        res.status(400).json({ error: 'invalid_ai_role', message: `Pick an AI hero role: ${AI_HERO_ROLES.join(', ')}.` });
        return;
      }
      res.status(400).json({ error: 'invalid_size', message: `Pick ${GENERATED_PARTY_MIN} to ${GENERATED_PARTY_MAX} heroes.` });
      return;
    }
    const rolled = pickRandomPartyArchetypes(query.data.size);
    const heroes: GeneratedPartyResponse['heroes'] = rolled
      .map(({ name, class: heroClass, species, quirk, stats }) => ({ name, class: heroClass, species, quirk, stats }));
    if (query.data.aiRole) {
      const { name, class: heroClass, species, quirk, stats } = pickAiHeroArchetype(query.data.aiRole, rolled);
      heroes.push({ name, class: heroClass, species, quirk, stats, playedBy: 'ai', aiRole: query.data.aiRole });
    }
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

    const result = editHero({ session, namespaceId: req.namespaceId, heroId: charId, characterData });
    if (!result.ok) {
      res.status(result.status).json(result.body.error === 'not_found' ? { error: result.body.message } : result.body);
      return;
    }
    res.json(result.hero);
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
