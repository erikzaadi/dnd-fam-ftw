import { Router, type RequestHandler, type Response } from 'express';
import { denyDeviceSessions } from '../middleware/auth.js';
import { z } from 'zod';
import { broadcastSessionChanged, broadcastSessionListUpdate, broadcastSessionUpdated, broadcastUpdate } from '../realtime/sessionEvents.js';
import { cloneOnboardingAdventure, createInstantStartSession, startInstantStartOpening } from '../services/quickStartService.js';
import { ImageService } from '../services/imageService.js';
import { ensurePartyAppearances } from '../services/heroAppearanceService.js';
import { SettingsService } from '../services/settingsService.js';
import { turnHistoryRepository } from '../repositories/turnHistoryRepository.js';
import { refreshDmPrepImageBriefAndPreview, triggerPreviewRegen } from '../services/sessionPreviewService.js';
import { generateHandWrittenSeedPictures, joinDmPrep, seedsWithoutPictures, splitHandWrittenDmPrep } from '../services/handWrittenDmPrep.js';
import { afterDmPrepChange, dmPrepPatch } from '../services/dmPrepEditService.js';
import { StorySummaryService } from '../services/storySummaryService.js';
import { RealmOriginStoryService } from '../services/realmOriginStoryService.js';
import { TEXT_LIMITS } from '@dnd-fam-ftw/shared';
import { ADVENTURE_FORMAT_VALUES, DIFFICULTY_VALUES, GAME_MODE_VALUES, type AdventureDmPrepResponse } from '../types.js';
import { changeAdventureFormat } from '../services/adventureLifecycleService.js';
import { writeAdventureFormatChangeSync, type FormatChangeXp } from '../services/encounterXpBackPay.js';
import { ensureEveningObjective } from '../services/adventureObjectiveService.js';
import { sendRateLimitResponse } from './routeErrors.js';
import { booleanBodySchema, parseBody } from './routeValidation.js';
import { registerSessionIdParam } from '../middleware/sessionParam.js';
import { runBackground } from '../middleware/runBackground.js';
import { sessionRepository, type SessionPatch } from '../repositories/sessionRepository.js';
import { operationRepository } from '../repositories/operationRepository.js';
import { applyGuardedSessionMutation } from '../services/sessionMutationService.js';
import { acceptSessionOperation, respondToAcceptance, runSessionOperation } from '../services/sessionOperationService.js';
import { generateAndCommitInitialTurn } from '../services/initialTurnService.js';
import { attachTurnImage } from '../services/turnSideEffectService.js';
import { toPublicAdventure, toPublicSession } from '../services/sessionProjection.js';
import { AdventureCapReached, assertAdventureCap, checkAdventureCap, type AdventureCapRefusal } from '../services/paidWorkAdmission.js';
import { AdventureBusyError, deleteAdventure } from '../archive/adventureDeletion.js';
import { requirePaidWork } from '../middleware/usageAdmission.js';
import { imagePolicyOf, startMissingPortraits } from '../services/heroPortraitBackfill.js';
import { campaignTemplateRepository } from '../repositories/campaignTemplateRepository.js';
import { heroesFromTemplateParty, startFromTemplate } from '../services/campaignTemplateStart.js';

const worldDescriptionText = z.string().max(TEXT_LIMITS.worldDescription);
const dmPrepText = z.string().max(TEXT_LIMITS.dmPrep);

const createSessionBodySchema = z.object({
  worldDescription: worldDescriptionText.optional(),
  difficulty: z.enum(DIFFICULTY_VALUES).optional(),
  gameMode: z.enum(GAME_MODE_VALUES).optional(),
  dmPrep: dmPrepText.optional(),
  // Omitted by older clients: new sessions still default to one evening.
  adventureFormat: z.enum(ADVENTURE_FORMAT_VALUES).optional(),
  // A campaign template of this realm (#159): fills what the request leaves out, and the
  // adventure is always long-lived.
  templateId: z.string().min(1).max(64).optional(),
});

const patchSessionBodySchema = z.object({
  difficulty: z.enum(DIFFICULTY_VALUES).optional(),
  gameMode: z.enum(GAME_MODE_VALUES).optional(),
  dmPrep: dmPrepText.optional(),
  worldDescription: worldDescriptionText.optional(),
  adventureFormat: z.enum(ADVENTURE_FORMAT_VALUES).optional(),
  // Realm setting "Suggest ideas each turn".
  narrationStyle: z.enum(['plain', 'grand']).optional(),
  autoIdeas: z.boolean().optional(),
  expectedRevision: z.number().int().min(0).optional(),
});

const regenerateDmPrepBodySchema = z.object({
  difficulty: z.enum(DIFFICULTY_VALUES).optional(),
  gameMode: z.enum(GAME_MODE_VALUES).optional(),
  worldDescription: worldDescriptionText.optional(),
}).optional();

// 403 with the cap refusal (without its limit field, as the route always answered).
const sendAdventureCapRefusal = (res: Response, refusal: AdventureCapRefusal): void => {
  res.status(403).json({ error: refusal.error, message: refusal.message });
};

// Early check, before any naming work. The insert checks again in its transaction.
const refuseOverAdventureCap = (namespaceId: string, res: Response): boolean => {
  const refusal = checkAdventureCap(namespaceId);
  if (refusal) {
    sendAdventureCapRefusal(res, refusal);
  }
  return refusal !== null;
};

export const createSessionRouter = () => {
  const router = Router();
  registerSessionIdParam(router);

  router.get('/sessions', async (req, res) => {
    const sessions = await sessionRepository.listSessions(req.namespaceId);
    res.json(sessions);
  });

  const startOnboarding: RequestHandler = async (req, res) => {
    if (refuseOverAdventureCap(req.namespaceId, res)) {
      return;
    }
    let id: string;
    try {
      id = cloneOnboardingAdventure(req.namespaceId);
    } catch (err) {
      if (err instanceof AdventureCapReached) {
        sendAdventureCapRefusal(res, err.refusal);
        return;
      }
      throw err;
    }
    broadcastSessionChanged(req.namespaceId, id, 'created');
    res.json({ id });
  };

  router.post('/session/onboarding-start', requirePaidWork('website'), startOnboarding);

  // Deprecated alias for cached clients. Keep it tied to onboarding.
  router.post('/session/quick-start', (_req, _res, next) => {
    console.warn('Deprecated POST /session/quick-start called. Use POST /session/onboarding-start.');
    next();
  }, requirePaidWork('website'), startOnboarding);

  // The UI calls instant start "Quick Start".
  router.post('/session/instant-start', requirePaidWork('website'), async (req, res) => {
    if (refuseOverAdventureCap(req.namespaceId, res)) {
      return;
    }

    const savingsMode = !SettingsService.get(req.namespaceId).imagesEnabled;
    let session;
    try {
      session = await createInstantStartSession(req.namespaceId, { savingsMode });
    } catch (err) {
      if (err instanceof AdventureCapReached) {
        sendAdventureCapRefusal(res, err.refusal);
        return;
      }
      throw err;
    }

    // Accept the opening turn as an operation before responding, so a player who opens
    // the session immediately sees it pending instead of an empty, actionable stage.
    startInstantStartOpening(session, req.namespaceId);
    broadcastSessionChanged(req.namespaceId, session.id, 'created');
    res.json({ id: session.id, savingsMode });
  });

  router.delete('/session/:id', denyDeviceSessions, async (req, res) => {
    const sessionId = req.params.id as string;
    try {
      await deleteAdventure(sessionId);
    } catch (err) {
      if (err instanceof AdventureBusyError) {
        res.status(409).json({ error: 'operation_in_progress', message: err.message });
        return;
      }
      throw err;
    }
    broadcastSessionChanged(req.namespaceId, sessionId, 'deleted');
    res.json({ success: true });
  });

  router.post('/session/create', requirePaidWork('website'), async (req, res) => {
    const body = parseBody(req, res, createSessionBodySchema);
    if (!body) {
      return;
    }
    const template = body.templateId ? campaignTemplateRepository.get(req.namespaceId, body.templateId) : null;
    if (body.templateId && !template) {
      res.status(404).json({ error: 'template_not_found', message: 'That template is gone. Pick another one.' });
      return;
    }
    const fromTemplate = template ? startFromTemplate(template, body) : null;
    const { worldDescription, difficulty, gameMode } = fromTemplate ?? body;
    const adventureFormat = fromTemplate ? 'long_lived' : body.adventureFormat ?? 'one_evening';
    const handWritten = fromTemplate ? fromTemplate.handWritten : body.dmPrep ? splitHandWrittenDmPrep(body.dmPrep) : null;
    const dmPrep = handWritten?.dmPrep;
    try {
      if (refuseOverAdventureCap(req.namespaceId, res)) {
        return;
      }
      const savingsMode = !SettingsService.get(req.namespaceId).imagesEnabled;
      const session = await sessionRepository.createSession(worldDescription, difficulty, savingsMode, req.namespaceId, gameMode, dmPrep || undefined, undefined, undefined, adventureFormat, undefined, () => assertAdventureCap(req.namespaceId));
      if (handWritten?.seeds) {
        sessionRepository.patchSessionSync(session.id, { dmPrepEncounters: handWritten.seeds });
        console.log(`[DmPrep] ${handWritten.seeds.length} hand-written encounter seed(s) stored for session ${session.id}`);
        generateHandWrittenSeedPictures(session.id, handWritten.seeds);
      }
      if (template?.party.length) {
        // A ready party (#160): fresh heroes, so Assemble Heroes opens with them.
        session.party = heroesFromTemplateParty(template.party, session);
        session.activeCharacterId = session.party[0].id;
        sessionRepository.updateSessionSync(session.id, session);
      }
      broadcastSessionChanged(req.namespaceId, session.id, 'created');
      // Player-written DM Prep (even seeds alone) is kept; the AI brief only fills an empty one.
      if (handWritten) {
        refreshDmPrepImageBriefAndPreview(session.id, dmPrep, req.namespaceId);
        if (adventureFormat === 'one_evening') {
          // Explicit format wins over prose about campaign length: long notes become
          // a bounded chapter within that world.
          runBackground(`evening-objective session=${session.id}`, () => ensureEveningObjective(session.id));
        }
      } else {
        runBackground(`campaign-brief session=${session.id}`, async () => {
          await StorySummaryService.generateCampaignBrief(
            session.id,
            worldDescription,
            session.displayName,
            difficulty,
            gameMode,
            { onMediaReady: () => triggerPreviewRegen(session.id, req.namespaceId), adventureFormat },
          );
        });
        triggerPreviewRegen(session.id, req.namespaceId);
      }
      res.json(session);
    } catch (error: unknown) {
      if (error instanceof AdventureCapReached) {
        sendAdventureCapRefusal(res, error.refusal);
        return;
      }
      if (sendRateLimitResponse(res, error)) {
        return;
      }
      throw error;
    }
  });

  router.get('/session/:id', async (req, res) => {
    res.json(toPublicSession(req.session!));
  });

  // The DM Prep to edit in the campaign wizard: prose and stored seeds (without pictures)
  // as one text, like the session list's DM Prep, plus the revision to save against.
  router.get('/session/:id/dm-prep', async (req, res) => {
    const session = req.session!;
    const seeds = session.dmPrepEncounters?.length ? seedsWithoutPictures(session.dmPrepEncounters) : null;
    const result: AdventureDmPrepResponse = {
      revision: session.revision ?? 0,
      dmPrep: joinDmPrep(session.dmPrep ?? '', seeds),
      finished: !!session.gameOver,
      displayName: session.displayName,
      ...(session.worldDescription ? { worldDescription: session.worldDescription } : {}),
      difficulty: session.difficulty,
      ...(session.gameMode ? { gameMode: session.gameMode } : {}),
      adventureFormat: session.adventure?.format ?? 'long_lived',
    };
    res.json(result);
  });

  router.patch('/session/:id', async (req, res) => {
    const session = req.session!;
    const sessionId = req.params.id as string;
    const body = parseBody(req, res, patchSessionBodySchema);
    if (!body) {
      return;
    }
    const { difficulty, gameMode, worldDescription, adventureFormat, autoIdeas, narrationStyle, expectedRevision } = body;
    const dmPrepChange = body.dmPrep === undefined ? undefined : dmPrepPatch(session, body.dmPrep);
    if (adventureFormat !== undefined && (!session.adventure || session.adventure.status !== 'active')) {
      res.status(409).json({ error: 'adventure_completed', message: 'The format of a finished adventure can be chosen when continuing the world.' });
      return;
    }
    const nextAdventure = adventureFormat !== undefined && session.adventure
      ? changeAdventureFormat(session.adventure, adventureFormat)
      : undefined;
    const patch: SessionPatch = {};
    if (difficulty !== undefined) {
      patch.difficulty = difficulty;
    }
    if (gameMode !== undefined) {
      patch.gameMode = gameMode;
    }
    if (dmPrepChange) {
      Object.assign(patch, dmPrepChange);
    }
    if (worldDescription !== undefined) {
      patch.worldDescription = worldDescription || null;
    }
    if (narrationStyle !== undefined) {
      patch.narrationStyle = narrationStyle;
    }
    if (autoIdeas !== undefined) {
      patch.autoIdeas = autoIdeas;
    }
    const written: { formatChange?: FormatChangeXp } = {};
    const mutation = applyGuardedSessionMutation(sessionId, expectedRevision, () => {
      sessionRepository.patchSessionSync(sessionId, patch);
      if (nextAdventure) {
        // Switching to long-lived pays the XP of encounters already won this chapter, once.
        written.formatChange = writeAdventureFormatChangeSync(session, nextAdventure);
      }
    });
    if (!mutation.ok) {
      res.status(mutation.status).json(mutation.body);
      return;
    }
    const { formatChange } = written;
    broadcastSessionChanged(req.namespaceId, sessionId, 'updated');
    broadcastSessionUpdated(sessionId, mutation.revision, {
      ...(patch.difficulty !== undefined && { difficulty: patch.difficulty }),
      ...(patch.gameMode !== undefined && { gameMode: patch.gameMode }),
      ...(patch.narrationStyle && { narrationStyle: patch.narrationStyle }),
      ...(patch.autoIdeas !== undefined && { autoIdeas: patch.autoIdeas }),
      ...(formatChange && { adventure: formatChange.adventure }),
      ...(formatChange?.party && { party: formatChange.party }),
    });
    if (formatChange?.party) {
      console.log(`[XP] session=${sessionId} paid XP for ${formatChange.paidEncounterIds.length} earlier win(s) and ${formatChange.paidStoryAwards.length} riddle or deal award(s) on switching to long-lived`);
    }
    if (nextAdventure?.format === 'one_evening' && !nextAdventure.objective) {
      runBackground(`evening-objective session=${sessionId}`, () => ensureEveningObjective(sessionId));
    }
    if (dmPrepChange) {
      afterDmPrepChange(sessionId, dmPrepChange, req.namespaceId);
    } else if (worldDescription !== undefined) {
      // Settings-only patches (difficulty, pacing) never regenerate art.
      triggerPreviewRegen(sessionId, req.namespaceId);
    }
    res.json({
      id: session.id,
      revision: mutation.revision,
      difficulty: patch.difficulty ?? session.difficulty,
      gameMode: patch.gameMode ?? session.gameMode,
      dmPrep: patch.dmPrep !== undefined ? patch.dmPrep : session.dmPrep,
      worldDescription: patch.worldDescription !== undefined ? (patch.worldDescription ?? undefined) : session.worldDescription,
      narrationStyle: patch.narrationStyle ?? session.narrationStyle ?? 'plain',
      autoIdeas: patch.autoIdeas ?? !!session.autoIdeas,
      ...(formatChange && { adventure: toPublicAdventure(formatChange.adventure) }),
      ...(formatChange?.party && { party: formatChange.party }),
    });
  });

  router.post('/session/:id/preview-image', requirePaidWork('website'), async (req, res) => {
    const session = req.session!;
    if (session.savingsMode) {
      res.json({ previewImageUrl: null });
      return;
    }
    const result = await ImageService.generateSessionPreview(session);
    if (result) {
      sessionRepository.updateSessionPreviewImage(session.id, result.url);
      broadcastUpdate(session.id, 'image_ready', { target: 'session_preview', imageUrl: result.url });
      broadcastSessionListUpdate(req.namespaceId, 'preview_image_available', { sessionId: session.id, previewImageUrl: result.url });
    }
    res.json({ previewImageUrl: result?.url ?? null });
  });

  router.post('/session/:id/regenerate-dm-prep', requirePaidWork('website'), async (req, res) => {
    const session = req.session!;
    const body = parseBody(req, res, regenerateDmPrepBodySchema);
    if (body === undefined && req.body !== undefined && Object.keys(req.body as Record<string, unknown>).length > 0) {
      return;
    }
    const worldDescription = body?.worldDescription !== undefined ? (body.worldDescription || undefined) : session.worldDescription;
    const difficulty = body?.difficulty ?? session.difficulty;
    const gameMode = body?.gameMode ?? session.gameMode;
    const brief = await StorySummaryService.generateCampaignBrief(
      session.id,
      worldDescription,
      session.displayName,
      difficulty,
      gameMode,
      { mediaMode: 'inline', adventureFormat: session.adventure?.format },
    );
    if (!brief) {
      res.status(500).json({ error: 'Failed to generate campaign brief' });
      return;
    }
    const updated = await sessionRepository.getSession(session.id);
    res.json({ dmPrep: brief, dmPrepEncounters: updated?.dmPrepEncounters ?? null });
  });

  router.post('/session/:id/start', requirePaidWork('website'), async (req, res) => {
    const sessionId = req.params.id as string;
    const session = req.session!;

    const history = await turnHistoryRepository.getTurnHistory(sessionId);
    if (history.length > 0) {
      res.json({ success: true, message: 'Already started' });
      return;
    }

    // Starting is an operation like any other: a second concurrent start is rejected
    // by the session guard instead of generating a duplicate opening turn.
    const acceptance = acceptSessionOperation({
      sessionId,
      namespaceId: req.namespaceId,
      kind: 'start',
      payload: { kind: 'start' },
    });
    if (acceptance.type !== 'accepted') {
      respondToAcceptance(res, acceptance);
      return;
    }
    const operation = acceptance.operation;

    const started: { result?: NonNullable<Awaited<ReturnType<typeof generateAndCommitInitialTurn>>> } = {};
    await runSessionOperation(operation, async () => {
      const result = await generateAndCommitInitialTurn({ sessionId, operationId: operation.id });
      if (!result) {
        return { error: 'not_found', message: 'Session not found' };
      }
      started.result = result;
    });
    const finished = operationRepository.get(sessionId, operation.id);
    if (!started.result || finished?.status !== 'completed') {
      if (finished?.errorCode === 'rate_limit') {
        res.status(429).json({ error: 'rate_limit', message: finished.errorMessage });
        return;
      }
      res.status(500).json({ error: finished?.errorCode ?? 'turn_failed', message: finished?.errorMessage ?? 'Could not start the adventure. Please try again.' });
      return;
    }
    const { turn: initialTurn, state } = started.result;
    res.json({ success: true });

    if (!session.savingsMode && initialTurn.id) {
      const turnId = initialTurn.id;
      if (session.previewImageUrl) {
        await attachTurnImage(sessionId, turnId, { url: session.previewImageUrl, storageKey: '', storageProvider: '' });
      } else {
        runBackground(`start-image session=${sessionId}`, async () => {
          const party = await ensurePartyAppearances(state.party);
          const result = await ImageService.generateImage(
            initialTurn.imagePrompt || 'A fantasy realm establishing scene',
            sessionId,
            state.turn,
            undefined,
            undefined,
            {
              worldDescription: state.worldDescription,
              dmPrepImageBrief: state.dmPrepImageBrief,
              party,
              featuredCharacterId: state.activeCharacterId,
              currentTensionLevel: initialTurn.currentTensionLevel,
            },
          );
          if (result) {
            await attachTurnImage(sessionId, turnId, result);
          }
        });
      }
    }
  });

  router.get('/session/:id/origin-story', async (req, res) => {
    const session = req.session!;
    res.json({
      originStory: session.originStory ?? null,
      originStoryImageUrl: session.originStoryImageUrl ?? null,
    });
  });

  router.post('/session/:id/origin-story', requirePaidWork('website'), async (req, res) => {
    const session = req.session!;
    if (!session.party.length) {
      res.status(400).json({ error: 'No party members' });
      return;
    }
    if (session.originStory) {
      res.json({ originStory: session.originStory });
      return;
    }
    const originStory = await RealmOriginStoryService.generate(session.id);
    res.json({ originStory });
  });

  router.post('/session/:id/savings-mode', async (req, res) => {
    const body = parseBody(req, res, booleanBodySchema);
    if (!body) {
      return;
    }
    const { enabled } = body;
    const session = req.session!;
    const previousPolicy = imagePolicyOf(session);
    await sessionRepository.setSavingsMode(session.id, enabled);
    res.json({ savingsMode: enabled });
    // Heroes still showing initials get portraits once pictures are on.
    startMissingPortraits(session, previousPolicy, enabled ? 'off' : 'automatic', req.namespaceId);
  });

  return router;
};
