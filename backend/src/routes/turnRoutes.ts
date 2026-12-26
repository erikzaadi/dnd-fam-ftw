import { Router } from 'express';
import { z } from 'zod';
import { HISTORY_PAGE_SIZE, TEXT_LIMITS } from '@dnd-fam-ftw/shared';
import { sessionRepository } from '../repositories/sessionRepository.js';
import { turnHistoryRepository } from '../repositories/turnHistoryRepository.js';
import { isAcceptanceResult, submitTurnCommand } from '../services/turnCommand.js';
import { admitPaidWork, paidWorkRefusalStatus, type PaidWorkRefusal } from '../services/paidWorkAdmission.js';
import { getUsageContext } from '../lib/usageContext.js';
import { parseBody } from './routeValidation.js';
import { sendRateLimitResponse } from './routeErrors.js';
import { registerSessionIdParam } from '../middleware/sessionParam.js';
import { respondToAcceptance } from '../services/sessionOperationService.js';
import { operationRepository, toPublicOperation } from '../repositories/operationRepository.js';
import { toPublicTurn } from '../services/sessionProjection.js';
import { DIFFICULTY_VALUES, STAT_VALUES, type TurnHistoryPage } from '../types.js';
import { readCoherentSnapshot } from '../services/sessionSnapshotService.js';
import { summarizeAdventure } from '../services/playerSummaryService.js';
import { requirePaidWork } from '../middleware/usageAdmission.js';
import { playAiHeroTurn } from '../services/aiHeroTurnService.js';

const MAX_ACTION_LENGTH = TEXT_LIMITS.playerAction;

const actionBodySchema = z.object({
  action: z.string().trim().min(1).max(MAX_ACTION_LENGTH),
  statUsed: z.enum([...STAT_VALUES, 'none']),
  difficulty: z.enum(DIFFICULTY_VALUES).optional(),
  difficultyValue: z.number().int().min(1).max(30).nullish(),
  itemId: z.string().max(100).optional(),
  characterId: z.string().max(100).optional(),
  ownerCharId: z.string().max(100).optional(),
  targetCharacterId: z.string().max(100).optional(),
  targetCharId: z.string().max(100).optional(),
  actionType: z.enum(['use_item', 'give_item']).optional(),
  actionIntent: z.string().max(60).optional(),
  previewId: z.string().max(100).optional(),
  // Stable id of a suggestion from the latest turn; older ids are rejected as stale.
  choiceId: z.number().int().positive().optional(),
  // Client-generated idempotency key. Replaying it returns the original operation.
  requestId: z.string().min(1).max(100).optional(),
  // Revision the client acted on. Omitted by legacy clients.
  expectedRevision: z.number().int().min(0).optional(),
});

// The AI hero's turn (#376). auto: sent by a countdown, refused when no family hero can act.
const aiHeroTurnBodySchema = z.object({
  requestId: z.string().min(1).max(100).optional(),
  expectedRevision: z.number().int().min(0),
  auto: z.boolean().optional(),
  // The family's suggestion; empty means none.
  hint: z.string().trim().max(TEXT_LIMITS.aiHeroHint).optional(),
}).strict();

const pageLimit = z.coerce.number().int().min(1).max(100);
const historyQuerySchema = z.object({
  limit: pageLimit.optional(),
  // Only turns older than this turn id.
  before: z.coerce.number().int().positive().optional(),
});
const snapshotQuerySchema = z.object({ historyLimit: pageLimit.optional() });

export const createTurnRouter = () => {
  const router = Router();
  registerSessionIdParam(router);

  router.get('/session/:id/summary', requirePaidWork('summary'), async (req, res) => {
    const [history, session] = await Promise.all([
      turnHistoryRepository.getTurnHistory(req.params.id as string),
      sessionRepository.getSession(req.params.id as string),
    ]);
    try {
      res.json({ summary: await summarizeAdventure(session, history) });
    } catch (err: unknown) {
      if (!sendRateLimitResponse(res, err)) {
        throw err;
      }
    }
  });

  router.post('/session/:id/action', async (req, res) => {
    const body = parseBody(req, res, actionBodySchema);
    if (!body) {
      return;
    }
    const sessionId = req.params.id as string;
    const { requestId, expectedRevision, ...request } = body;

    // The client receives turn data via turn_complete SSE and errors via turn_error SSE,
    // and can always recover the outcome from /snapshot or the operation endpoint.
    const result = await submitTurnCommand<never, PaidWorkRefusal>({
      adventureId: sessionId,
      realmId: req.namespaceId,
      requestId,
      idempotencyPayload: request,
      expectedRevision,
      session: req.session!,
      prepareNewWork: () => ({ ok: true, request }),
      // After replay: a retry of an accepted action gets its operation even once the
      // budget is spent.
      admit: () => admitPaidWork('website', { namespaceId: req.namespaceId, attribution: getUsageContext()?.attribution }),
    });
    if (result.type === 'refused') {
      res.status(paidWorkRefusalStatus(result.refusal)).json(result.refusal);
      return;
    }
    if (result.type === 'invalid') {
      res.status(result.rejection.status).json(result.rejection.body);
      return;
    }
    if (isAcceptanceResult(result)) {
      respondToAcceptance(res, result);
    }
  });

  // Plays the turn of the AI hero who is up: one of the turn's ideas, picked by its role.
  // Paid work is admitted inside, after replay, like the action route.
  router.post('/session/:id/ai-hero-turn', async (req, res) => {
    const body = parseBody(req, res, aiHeroTurnBodySchema);
    if (!body) {
      return;
    }
    const result = await playAiHeroTurn<PaidWorkRefusal>({
      session: req.session!,
      realmId: req.namespaceId,
      requestId: body.requestId,
      expectedRevision: body.expectedRevision,
      auto: body.auto,
      hint: body.hint,
      admit: () => admitPaidWork('website', { namespaceId: req.namespaceId, attribution: getUsageContext()?.attribution }),
    });
    if (result.type === 'refused') {
      res.status(paidWorkRefusalStatus(result.refusal)).json(result.refusal);
      return;
    }
    if (result.type === 'blocked' || result.type === 'invalid') {
      res.status(result.rejection.status).json(result.rejection.body);
      return;
    }
    if (isAcceptanceResult(result)) {
      respondToAcceptance(res, result);
      return;
    }
    res.status(409).json({ error: 'turn_cancelled', message: 'The turn did not start. Try again.' });
  });

  router.get('/session/:id/snapshot', async (req, res) => {
    const query = snapshotQuerySchema.safeParse(req.query);
    if (!query.success) {
      res.status(400).json({ error: 'invalid_history_page' });
      return;
    }
    const snapshot = await readCoherentSnapshot(req.params.id as string, query.data.historyLimit);
    if (!snapshot) {
      res.status(503).json({ error: 'snapshot_unavailable', message: 'The session is changing quickly. Try again.' });
      return;
    }
    res.json(snapshot);
  });

  router.get('/session/:id/operations/:operationId', async (req, res) => {
    const operation = operationRepository.get(req.params.id as string, req.params.operationId as string);
    if (!operation) {
      res.status(404).json({ error: 'Operation not found' });
      return;
    }
    res.json(toPublicOperation(operation));
  });

  // With limit or before: one page ({ turns, olderCount }). Without: a plain array of every turn.
  router.get('/session/:id/history', async (req, res) => {
    const query = historyQuerySchema.safeParse(req.query);
    if (!query.success) {
      res.status(400).json({ error: 'invalid_history_page' });
      return;
    }
    const { limit, before } = query.data;
    if (limit !== undefined || before !== undefined) {
      const { turns, olderCount } = turnHistoryRepository.getTurnHistoryPage(req.params.id as string, { limit: limit ?? HISTORY_PAGE_SIZE, before });
      const page: TurnHistoryPage = { turns: turns.map(toPublicTurn), olderCount };
      res.json(page);
      return;
    }
    const history = await turnHistoryRepository.getTurnHistory(req.params.id as string);
    res.json(history.map(toPublicTurn));
  });

  return router;
};
