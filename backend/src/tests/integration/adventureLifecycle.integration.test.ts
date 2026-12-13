import type { AddressInfo } from 'net';
import type { Server } from 'http';
import express from 'express';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getDb } from '../../persistence/database.js';
import { createAdventureRouter } from '../../routes/adventureRoutes.js';
import { createTurnRouter } from '../../routes/turnRoutes.js';
import { createSessionRouter } from '../../routes/sessionRoutes.js';
import { GameEngine } from '../../services/gameEngine.js';
import { sessionRepository } from '../../repositories/sessionRepository.js';
import { createInitialArc, serializeArc } from '../../services/adventureLifecycleService.js';
import type { AdventureArcState, SessionSnapshot } from '../../types.js';
import { FIXED_NARRATION_OUTPUT, TURN_STRATEGIES, mockGenerateTurn, mockNarrateResolved, mockProposeMechanics, narratingMock, scriptTurnOutput } from './mockNarrationProvider.js';
import { cleanupIntegrationEnvironment, insertSessionState, makeTestSession, setupIntegrationEnvironment, type IntegrationTestPaths } from './testSessionFixtures.js';

vi.mock('../../providers/ai/AiProviderFactory.js', async () => {
  const { createStagedMockNarrationProvider } = await import('./mockNarrationProvider.js');
  return {
    createNarrationProvider: vi.fn(() => createStagedMockNarrationProvider()),
    // No chat client: the epilogue falls back to the deterministic ending.
    createChatClientForTier: vi.fn(() => {
      throw new Error('no provider in tests');
    }),
  };
});

let paths: IntegrationTestPaths;
let server: Server;
let baseUrl: string;

const setAdventure = (sessionId: string, format: 'one_evening' | 'long_lived', arc: Partial<AdventureArcState>, objective = 'Rescue the lost baker') => {
  getDb().prepare('UPDATE sessions SET adventure_format = ?, adventure_status = ?, adventure_arc = ?, adventure_objective = ?, adventure_plan = ? WHERE id = ?')
    .run(format, 'active', serializeArc({ ...createInitialArc(), ...arc }), objective, 'SECRET: the baker is the villain', sessionId);
};

const post = (path: string, body: Record<string, unknown>) => fetch(`${baseUrl}${path}`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

const snapshot = async (sessionId: string) => (await fetch(`${baseUrl}/session/${sessionId}/snapshot`)).json() as Promise<SessionSnapshot>;

const waitIdle = (sessionId: string) => vi.waitFor(async () => {
  expect((await snapshot(sessionId)).activeOperation).toBeNull();
});

const successfulRoll = () => vi.spyOn(GameEngine, 'rollDice').mockReturnValue({ roll: 18, total: 22 });

beforeAll(async () => {
  paths = setupIntegrationEnvironment('adventure-lifecycle');
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.namespaceId = 'local';
    req.userEmail = null;
    next();
  });
  app.use(createSessionRouter());
  app.use(createTurnRouter());
  app.use(createAdventureRouter());
  await new Promise<void>(resolve => {
    server = app.listen(0, () => resolve());
  });
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

beforeEach(() => {
  vi.restoreAllMocks();
  scriptTurnOutput();
});

afterEach(() => {
  delete process.env.AI_TURN_STRATEGY;
});

afterAll(async () => {
  await new Promise<void>(resolve => server.close(() => resolve()));
  cleanupIntegrationEnvironment(paths);
});

// The finale is decided by the narrating call's objectiveOutcome, which each strategy
// produces differently (monolith vs presentation), so these run under both.
describe.each(TURN_STRATEGIES)('one-evening lifecycle turns (E1/E2, %s)', (strategy) => {
  beforeEach(() => {
    process.env.AI_TURN_STRATEGY = strategy;
  });

  it('resolves a validated finale into a persisted ending with no choices and no hidden prep', async () => {
    const id = `evening-finale-${strategy}`;
    await insertSessionState(makeTestSession({ id }));
    // Finale was set up on the previous turn: this action is the decisive attempt.
    setAdventure(id, 'one_evening', { phase: 'finale', playerActionCount: 9, finaleStartedAtCount: 8, participatingHeroIds: ['char-pip', 'char-zara'] });
    scriptTurnOutput({ ...FIXED_NARRATION_OUTPUT, objectiveOutcome: 'resolved_success' });
    successfulRoll();

    const res = await post(`/session/${id}/action`, { action: 'Free the baker', statUsed: 'might', requestId: `finale-1-${strategy}`, expectedRevision: 0 });
    expect(res.status).toBe(202);
    await waitIdle(id);
    // The strategy under test narrated the turn (no silent fallback).
    expect(narratingMock(strategy)).toHaveBeenCalledTimes(1);

    const snap = await snapshot(id);
    expect(snap.session.adventure).toMatchObject({ status: 'completed', phase: 'epilogue', resolution: 'success' });
    expect(snap.latestOperation).toMatchObject({ status: 'completed', kind: 'action' });
    // One-evening adventures award no XP.
    expect(snap.session.party.map(hero => [hero.level, hero.xp])).toEqual([[1, 0], [1, 0]]);
    const conclusion = snap.history[snap.history.length - 1];
    expect(conclusion.turnType).toBe('conclusion');
    expect(conclusion.choices).toEqual([]);
    expect(snap.session.adventure?.conclusionTurnId).toBe(conclusion.id);
    expect(conclusion.narration).toContain('Pip');
    expect(conclusion.narration).toContain('Zara');
    expect(conclusion.narration).not.toContain('SECRET');
    expect(JSON.stringify(snap.session)).not.toContain('SECRET');

    // Completed adventures reject stale gameplay submissions.
    const stale = await post(`/session/${id}/action`, { action: 'Keep fighting', statUsed: 'might', requestId: `after-end-${strategy}` });
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ error: 'adventure_completed' });
  });

  it('ignores an unearned victory claim on a failed roll', async () => {
    const id = `evening-unearned-${strategy}`;
    await insertSessionState(makeTestSession({ id }));
    setAdventure(id, 'one_evening', { phase: 'finale', playerActionCount: 9, finaleStartedAtCount: 8 });
    scriptTurnOutput({ ...FIXED_NARRATION_OUTPUT, objectiveOutcome: 'resolved_success' });
    vi.spyOn(GameEngine, 'rollDice').mockReturnValue({ roll: 2, total: 4 });

    await post(`/session/${id}/action`, { action: 'Free the baker', statUsed: 'might', requestId: `fail-1-${strategy}` });
    await waitIdle(id);
    expect(narratingMock(strategy)).toHaveBeenCalledTimes(1);
    const snap = await snapshot(id);
    expect(snap.session.adventure).toMatchObject({ status: 'active', phase: 'finale', decisiveAttempts: 1 });
  });

  it('awards finale XP once in a long-lived adventure, then chapter XP on continue', async () => {
    const id = `long-lived-xp-${strategy}`;
    await insertSessionState(makeTestSession({ id }));
    setAdventure(id, 'long_lived', { phase: 'finale', playerActionCount: 9, finaleStartedAtCount: 8, wrapUpRequested: true, participatingHeroIds: ['char-pip', 'char-zara'] });
    scriptTurnOutput({ ...FIXED_NARRATION_OUTPUT, objectiveOutcome: 'resolved_success' });
    successfulRoll();

    const requestId = `xp-finale-${strategy}`;
    await post(`/session/${id}/action`, { action: 'Free the baker', statUsed: 'might', requestId, expectedRevision: 0 });
    await waitIdle(id);
    const ended = await snapshot(id);
    expect(ended.session.adventure).toMatchObject({ status: 'completed', resolution: 'success' });
    expect(ended.session.party.map(hero => [hero.level, hero.xp])).toEqual([[1, 75], [1, 75]]);

    // A replayed request returns the committed turn and awards nothing more.
    await post(`/session/${id}/action`, { action: 'Free the baker', statUsed: 'might', requestId });
    await waitIdle(id);
    expect((await snapshot(id)).session.party.map(hero => hero.xp)).toEqual([75, 75]);

    const continueRequest = { requestId: `xp-continue-${strategy}`, adventureFormat: 'long_lived' };
    expect((await post(`/session/${id}/adventure/continue`, continueRequest)).status).toBe(202);
    await waitIdle(id);
    const next = await snapshot(id);
    expect(next.session.adventure).toMatchObject({ status: 'active', chapter: 2 });
    expect(next.session.party.map(hero => [hero.level, hero.xp])).toEqual([[2, 175], [2, 175]]);
    // Reaching level 2 grows each hero's max HP by 2.
    expect(next.session.party.map(hero => hero.max_hp)).toEqual([12, 12]);

    await post(`/session/${id}/adventure/continue`, continueRequest);
    await waitIdle(id);
    expect((await snapshot(id)).session.party.map(hero => hero.xp)).toEqual([175, 175]);
  });

  it('names a hero who reaches level 10 as Ten-acious in that turn\'s narration', async () => {
    const id = `ten-acious-${strategy}`;
    const base = makeTestSession({ id });
    const [pip, zara] = base.party;
    await insertSessionState({ ...base, party: [{ ...pip, level: 9, xp: 4480 }, { ...zara, level: 9, xp: 4400 }] });
    setAdventure(id, 'long_lived', { phase: 'finale', playerActionCount: 9, finaleStartedAtCount: 8, wrapUpRequested: true, participatingHeroIds: ['char-pip', 'char-zara'] });
    scriptTurnOutput({ ...FIXED_NARRATION_OUTPUT, objectiveOutcome: 'resolved_success' });
    successfulRoll();

    await post(`/session/${id}/action`, { action: 'Free the baker', statUsed: 'might', requestId: `ten-acious-finale-${strategy}`, expectedRevision: 0 });
    await waitIdle(id);
    const ended = await snapshot(id);
    expect(ended.session.party.map(hero => hero.level)).toEqual([10, 9]);
    expect(ended.history.filter(turn => turn.narration.includes('Ten-acious')).map(turn => turn.narration.endsWith('Pip has reached level 10 and is now Ten-acious!'))).toEqual([true]);

    expect((await post(`/session/${id}/adventure/continue`, { requestId: `ten-acious-continue-${strategy}`, adventureFormat: 'long_lived' })).status).toBe(202);
    await waitIdle(id);
    const next = await snapshot(id);
    expect(next.session.party.map(hero => hero.level)).toEqual([10, 10]);
    const opening = next.history[next.history.length - 1];
    expect(opening.turnType).toBe('chapter_start');
    expect(opening.narration.endsWith('Zara has reached level 10 and is now Ten-acious!')).toBe(true);
  });

  it('never auto-completes a long-lived session', async () => {
    const id = `long-lived-${strategy}`;
    await insertSessionState(makeTestSession({ id }));
    setAdventure(id, 'long_lived', { phase: 'development', playerActionCount: 40 });
    scriptTurnOutput({ ...FIXED_NARRATION_OUTPUT, objectiveOutcome: 'resolved_success' });
    successfulRoll();
    for (const requestId of ['l1', 'l2', 'l3']) {
      await post(`/session/${id}/action`, { action: 'Explore', statUsed: 'might', requestId: `${requestId}-${strategy}` });
      await waitIdle(id);
    }
    expect(narratingMock(strategy)).toHaveBeenCalledTimes(3);
    expect((await snapshot(id)).session.adventure).toMatchObject({ status: 'active', phase: 'development', playerActionCount: 43 });
  });

});

// No gameplay turn involved: the same under either strategy.
describe('one-evening lifecycle (E1/E2)', () => {
  it('ends early with an epilogue without rolling, then continues the world as a new chapter', async () => {
    await insertSessionState(makeTestSession({ id: 'end-here' }));
    setAdventure('end-here', 'one_evening', { phase: 'development', playerActionCount: 4 });
    const before = await sessionRepository.getSession('end-here');

    const end = await post('/session/end-here/adventure/end', { requestId: 'end-1' });
    expect(end.status).toBe(202);
    await waitIdle('end-here');
    const ended = await snapshot('end-here');
    expect(ended.session.adventure).toMatchObject({ status: 'completed', resolution: 'ended_early' });
    expect(ended.session.activeCharacterId).toBe(before?.activeCharacterId);
    expect(mockGenerateTurn).not.toHaveBeenCalled();
    expect(mockProposeMechanics).not.toHaveBeenCalled();
    expect(mockNarrateResolved).not.toHaveBeenCalled();

    // Replaying the same request never writes a second epilogue.
    const replay = await post('/session/end-here/adventure/end', { requestId: 'end-1' });
    expect(replay.status).toBe(200);
    expect((await snapshot('end-here')).history.filter(t => t.turnType === 'conclusion')).toHaveLength(1);

    const cont = await post('/session/end-here/adventure/continue', { requestId: 'cont-1', adventureFormat: 'long_lived' });
    expect(cont.status).toBe(202);
    await waitIdle('end-here');
    const next = await snapshot('end-here');
    expect(next.session.adventure).toMatchObject({ status: 'active', format: 'long_lived', chapter: 2, playerActionCount: 0 });
    expect(next.session.adventure?.objective).toBeUndefined();
    expect(next.history.map(t => t.turnType)).toEqual(['conclusion', 'chapter_start']);
    // The completed chapter was one evening: no chapter XP.
    expect(next.session.party.every(hero => hero.xp === 0)).toBe(true);
  });

  it('wrap-up requests a finale without spending a turn, and settings patches are guarded', async () => {
    await insertSessionState(makeTestSession({ id: 'wrap-up' }));
    setAdventure('wrap-up', 'long_lived', { phase: 'development', playerActionCount: 5 });
    const res = await post('/session/wrap-up/adventure/wrap-up', {});
    expect(res.status).toBe(200);
    const snap = await snapshot('wrap-up');
    expect(snap.session.adventure).toMatchObject({ wrapUpRequested: true, phase: 'finale', finaleStartedAtCount: 5, status: 'active' });
    expect(snap.history).toHaveLength(0);
    expect(snap.revision).toBe(1);
  });

  it('new sessions default to one evening while migrated rows stay long-lived', async () => {
    const created = await sessionRepository.createSession('A realm', 'normal', true, 'local', 'balanced', undefined, 'New Realm');
    expect(created.adventure?.format).toBe('one_evening');
    await insertSessionState(makeTestSession({ id: 'legacy-row' }));
    expect((await sessionRepository.getSession('legacy-row'))?.adventure?.format).toBe('long_lived');
  });
});
