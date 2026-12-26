import type { AddressInfo } from 'net';
import type { Server } from 'http';
import express from 'express';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getDb } from '../../persistence/database.js';
import { riddleRepository } from '../../repositories/riddleRepository.js';
import { sessionRepository } from '../../repositories/sessionRepository.js';
import { turnHistoryRepository } from '../../repositories/turnHistoryRepository.js';
import { createInitialArc, serializeArc } from '../../services/adventureLifecycleService.js';
import { createTurnRouter } from '../../routes/turnRoutes.js';
import { resetIdeasStateForTests } from '../../services/ideasService.js';
import { createNarrationProvider } from '../../providers/ai/AiProviderFactory.js';
import type { NarrationChoice, NarrationInput, NarrationOutput } from '../../providers/ai/narration/NarrationProvider.js';
import type { Character, SessionSnapshot, TurnResult } from '../../types.js';
import { createMockNarrationProvider, FIXED_NARRATION_OUTPUT, mockGenerateTurn, pinTurnStrategy, resetMockNarrationProvider } from './mockNarrationProvider.js';
import { cleanupIntegrationEnvironment, insertSessionState, makeTestSession, setupIntegrationEnvironment, type IntegrationTestPaths } from './testSessionFixtures.js';

vi.mock('../../providers/ai/AiProviderFactory.js', async () => {
  const { createMockNarrationProvider } = await import('./mockNarrationProvider.js');
  return {
    createNarrationProvider: vi.fn(() => createMockNarrationProvider()),
    createChatClientForTier: vi.fn(),
  };
});

// The AI hero's turn route (#378), end to end: stored ideas, the pick, the turn and its
// history row. Ideas are stored up front so no provider call is needed for them.
pinTurnStrategy('parallel');

let paths: IntegrationTestPaths;
let server: Server;
let baseUrl: string;

const IDEAS = [
  { label: 'Press the attack', difficulty: 'normal' as const, stat: 'might' as const },
  { label: 'Heal Pip with a soothing spell', difficulty: 'easy' as const, stat: 'magic' as const },
  { label: 'Taunt the goblin', difficulty: 'easy' as const, stat: 'mischief' as const },
];

const pipAnd = (pip: Partial<Character>, zara: Partial<Character>): Character[] => {
  const [basePip, baseZara] = makeTestSession().party;
  return [{ ...basePip, ...pip }, { ...baseZara, ...zara }];
};

// An adventure where Zara, an AI healer, is up and this turn's ideas are stored.
const seed = async (id: string, options: { pip?: Partial<Character>; activeCharacterId?: string; ideas?: TurnResult['choices'] } = {}) => {
  const activeCharacterId = options.activeCharacterId ?? 'char-zara';
  await insertSessionState(makeTestSession({
    id,
    activeCharacterId,
    party: pipAnd({ hp: 2, ...options.pip }, { playedBy: 'ai', aiRole: 'healer' }),
  }));
  const turn: TurnResult = {
    narration: 'Pip trips over a pot.',
    choices: options.ideas ?? IDEAS,
    imagePrompt: null,
    imageSuggested: false,
    lastAction: null,
    turnType: 'normal',
  };
  const turnId = turnHistoryRepository.insertTurnResultSync(id, turn, 'char-pip');
  turnHistoryRepository.setIdeasMetaSync(turnId, 0, activeCharacterId, false);
  return turnId;
};

const postAiTurn = (id: string, body: Record<string, unknown>) => fetch(`${baseUrl}/session/${id}/ai-hero-turn`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

const settled = async (id: string, revision: number) => {
  await vi.waitFor(async () => {
    const snapshot = await (await fetch(`${baseUrl}/session/${id}/snapshot`)).json() as SessionSnapshot;
    expect(snapshot.activeOperation).toBeNull();
    expect(snapshot.revision).toBe(revision);
  });
  const history = await turnHistoryRepository.getTurnHistory(id);
  return history[history.length - 1];
};

beforeAll(async () => {
  paths = setupIntegrationEnvironment('ai-hero-turn');
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.namespaceId = 'local';
    req.userEmail = null;
    next();
  });
  app.use(createTurnRouter());
  await new Promise<void>(resolve => {
    server = app.listen(0, () => resolve());
  });
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

beforeEach(() => {
  resetMockNarrationProvider();
  resetIdeasStateForTests();
});

afterEach(() => {
  vi.restoreAllMocks();
});

afterAll(async () => {
  await new Promise<void>(resolve => server.close(() => resolve()));
  cleanupIntegrationEnvironment(paths);
});

describe('POST /session/:id/ai-hero-turn', () => {
  it('lets an AI healer heal the hurt ally, as an ordinary suggested choice marked as played by the AI', async () => {
    await seed('ai-heal');
    const res = await postAiTurn('ai-heal', { requestId: 'heal-1', expectedRevision: 0 });
    expect(res.status).toBe(202);

    const turn = await settled('ai-heal', 1);
    expect(turn.lastAction?.actionAttempt).toBe('Heal Pip with a soothing spell');
    expect(turn.characterId).toBe('char-zara');
    expect(turn.playedByAi).toBe(true);
    expect(mockGenerateTurn).toHaveBeenCalledTimes(1);
  });

  it('plays one turn when two screens call at once; the other gets a 409', async () => {
    await seed('ai-race');
    let release!: (output: NarrationOutput) => void;
    mockGenerateTurn.mockImplementationOnce(() => new Promise(resolve => {
      release = resolve;
    }));
    const [first, second] = await Promise.all([
      postAiTurn('ai-race', { requestId: 'tv', expectedRevision: 0 }),
      postAiTurn('ai-race', { requestId: 'tablet', expectedRevision: 0 }),
    ]);
    expect([first.status, second.status].sort()).toEqual([202, 409]);
    const refused = first.status === 409 ? first : second;
    expect((await refused.json() as { error: string }).error).toMatch(/^(operation_in_progress|stale_revision)$/);

    await vi.waitFor(() => expect(release).toBeDefined());
    release(FIXED_NARRATION_OUTPUT);
    await settled('ai-race', 1);
    expect(await turnHistoryRepository.getTurnHistory('ai-race')).toHaveLength(2);
  });

  it('replays the same request ID without playing a second turn', async () => {
    await seed('ai-replay');
    const first = await postAiTurn('ai-replay', { requestId: 'once', expectedRevision: 0 });
    expect(first.status).toBe(202);
    const accepted = await first.json() as { operation: { id: string } };
    await settled('ai-replay', 1);

    const replay = await postAiTurn('ai-replay', { requestId: 'once', expectedRevision: 0 });
    expect(replay.status).toBe(200);
    expect(await replay.json()).toMatchObject({ replayed: true, operation: { id: accepted.operation.id, status: 'completed' } });
    expect(mockGenerateTurn).toHaveBeenCalledTimes(1);
    expect(await turnHistoryRepository.getTurnHistory('ai-replay')).toHaveLength(2);
  });

  it('refuses an automatic turn when every family hero is down, and plays it on a tap', async () => {
    await seed('ai-alone', { pip: { hp: 0, status: 'downed' } });
    const auto = await postAiTurn('ai-alone', { requestId: 'countdown', expectedRevision: 0, auto: true });
    expect(auto.status).toBe(409);
    expect(await auto.json()).toMatchObject({ error: 'family_heroes_down' });
    expect(mockGenerateTurn).not.toHaveBeenCalled();

    const tap = await postAiTurn('ai-alone', { requestId: 'tap', expectedRevision: 0 });
    expect(tap.status).toBe(202);
    const turn = await settled('ai-alone', 1);
    expect(turn.playedByAi).toBe(true);
  });

  it('holds an automatic turn until the table has had time to read the scene, never a tap', async () => {
    const turnId = await seed('ai-soon');
    const storedAgo = (seconds: number) => getDb().prepare("UPDATE turn_history SET createdAt = datetime('now', ?) WHERE id = ?").run(`-${seconds} seconds`, turnId);
    const auto = (requestId: string) => postAiTurn('ai-soon', { requestId, expectedRevision: 0, auto: true });

    // 200 letters take about 3 seconds to show, then the countdown runs for 10.
    getDb().prepare('UPDATE turn_history SET narration = ? WHERE id = ?').run('x'.repeat(200), turnId);
    storedAgo(5);
    const early = await auto('early');
    expect(early.status).toBe(409);
    const refusal = await early.json() as { error: string; retryAfterSeconds: number };
    expect(refusal.error).toBe('ai_turn_too_soon');
    expect(refusal.retryAfterSeconds).toBeGreaterThanOrEqual(7);
    expect(refusal.retryAfterSeconds).toBeLessThanOrEqual(8);
    expect(mockGenerateTurn).not.toHaveBeenCalled();

    // The longest scene still waits no more than a minute.
    getDb().prepare('UPDATE turn_history SET narration = ? WHERE id = ?').run('x'.repeat(5000), turnId);
    storedAgo(0);
    expect((await (await auto('long')).json() as { retryAfterSeconds: number }).retryAfterSeconds).toBeLessThanOrEqual(60);

    storedAgo(60);
    expect((await auto('later')).status).toBe(202);
    await settled('ai-soon', 1);

    await seed('ai-tap');
    expect((await postAiTurn('ai-tap', { requestId: 'tap-now', expectedRevision: 0 })).status).toBe(202);
    await settled('ai-tap', 1);
  });

  it('refuses a family hero, a stale revision and a body without a revision', async () => {
    await seed('ai-family', { activeCharacterId: 'char-pip' });
    const family = await postAiTurn('ai-family', { requestId: 'pip', expectedRevision: 0 });
    expect(family.status).toBe(409);
    expect(await family.json()).toMatchObject({ error: 'not_ai_hero' });

    await seed('ai-stale');
    const stale = await postAiTurn('ai-stale', { requestId: 'old', expectedRevision: 3 });
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ error: 'stale_revision', currentRevision: 0 });

    const missing = await postAiTurn('ai-stale', { requestId: 'none' });
    expect(missing.status).toBe(400);
    expect(mockGenerateTurn).not.toHaveBeenCalled();
    expect(await turnHistoryRepository.getTurnHistory('ai-family')).toHaveLength(1);
  });

  it('never ends the chapter in a finale: the next family hero gets the decisive try (#379)', async () => {
    await seed('ai-finale');
    // A one-evening finale already set up, so this action would be the decisive attempt.
    getDb().prepare('UPDATE sessions SET adventure_format = ?, adventure_status = ?, adventure_arc = ?, adventure_objective = ? WHERE id = ?')
      .run('one_evening', 'active', serializeArc({ ...createInitialArc(), phase: 'finale', playerActionCount: 9, finaleStartedAtCount: 8 }), 'Rescue the baker', 'ai-finale');
    mockGenerateTurn.mockResolvedValueOnce({ ...FIXED_NARRATION_OUTPUT, objectiveOutcome: 'resolved_success', sceneGoalAchieved: true });

    const res = await postAiTurn('ai-finale', { requestId: 'finale', expectedRevision: 0 });
    expect(res.status).toBe(202);
    const turn = await settled('ai-finale', 1);
    expect(turn.playedByAi).toBe(true);

    const input = mockGenerateTurn.mock.calls[0][0];
    expect(input.adventureDirective?.decisiveMoment).toBe(false);
    expect(input.aiHeroTurn).toEqual({ nextFamilyHeroName: 'Pip' });
    const after = await sessionRepository.getSession('ai-finale');
    expect(after?.adventure).toMatchObject({ status: 'active', phase: 'finale' });
    expect(after?.activeCharacterId).toBe('char-pip');
  });

  it('never solves an open riddle, even when an idea is its answer (#379)', async () => {
    const turnId = await seed('ai-riddle', {
      ideas: [
        { label: 'Say "a piano"', difficulty: 'easy', stat: 'magic', riddleAnswer: 'a piano', riddleCorrect: true },
        { label: 'A piano', difficulty: 'easy', stat: 'magic' },
      ],
    });
    riddleRepository.activate({
      sessionId: 'ai-riddle',
      sourceTurnId: turnId,
      sourceTurnNumber: 1,
      prompt: 'What has keys but opens no locks?',
      canonicalAnswer: 'a piano',
      aliases: ['piano'],
      wrongAnswers: [],
      answerKnown: true,
      source: 'narration',
    });

    const res = await postAiTurn('ai-riddle', { requestId: 'riddle', expectedRevision: 0 });
    expect(res.status).toBe(202);
    const turn = await settled('ai-riddle', 1);
    expect(turn.lastAction?.actionAttempt).toBe('A piano');
    expect(riddleRepository.getActive('ai-riddle')?.canonicalAnswer).toBe('a piano');
  });
});

describe('POST /session/:id/ai-hero-turn with a family hint (#554)', () => {
  const HINT = 'maybe look after Pip';
  // The next provider call serves these ideas; the turn after it uses the normal mock.
  const hintedWith = (generate: (input: NarrationInput) => Promise<{ choices: NarrationChoice[]; degraded: boolean }>) => {
    const generateIdeas = vi.fn(generate);
    vi.mocked(createNarrationProvider).mockImplementationOnce(() => ({ ...createMockNarrationProvider(), generateIdeas }));
    return generateIdeas;
  };
  const idea = (label: string, extra: Partial<NarrationChoice> = {}): NarrationChoice => ({ label, difficulty: 'normal', stat: 'magic', difficultyValue: 12, ...extra });

  beforeEach(() => {
    vi.mocked(createNarrationProvider).mockClear();
  });

  it('gives the hint to the ideas as player text and plays the idea the role picks, keeping the shared ideas', async () => {
    const turnId = await seed('hint-heal');
    const generateIdeas = hintedWith(async () => ({ choices: [idea(HINT), idea('Hum to the goblin'), idea('Heal Pip under a leafy shelter')], degraded: false }));
    expect((await postAiTurn('hint-heal', { requestId: 'h', expectedRevision: 0, hint: `  ${HINT} ` })).status).toBe(202);
    const turn = await settled('hint-heal', 1);
    expect(generateIdeas).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ familyHint: HINT, nextCharacterName: 'Zara' }));
    expect(turn.lastAction?.actionAttempt).toBe('Heal Pip under a leafy shelter');
    expect(turn.playedByAi).toBe(true);
    const seeded = (await turnHistoryRepository.getTurnHistory('hint-heal')).find(entry => entry.id === turnId);
    expect(seeded?.choices.map(choice => choice.label)).toEqual(IDEAS.map(choice => choice.label));
    expect(JSON.stringify(await turnHistoryRepository.getTurnHistory('hint-heal'))).not.toContain(HINT);
  });

  it('asks for no extra ideas without a hint, or with an empty one', async () => {
    for (const [id, body] of [['hint-none', {}], ['hint-empty', { hint: '  ' }]] as const) {
      await seed(id);
      expect((await postAiTurn(id, { requestId: 'h', expectedRevision: 0, ...body })).status).toBe(202);
      expect((await settled(id, 1)).lastAction?.actionAttempt).toBe('Heal Pip with a soothing spell');
    }
    // Once per turn, for the narration.
    expect(createNarrationProvider).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['throw', async () => {
      throw new Error('provider down');
    }],
    ['are only the fallback', async () => ({ choices: [idea('Look around')], degraded: true })],
    ['only repeat the hint', async () => ({ choices: [idea(HINT)], degraded: false })],
  ])('plays the usual pick when the hinted ideas %s', async (name, generate) => {
    const id = `hint-fallback-${name}`;
    await seed(id);
    hintedWith(generate);
    expect((await postAiTurn(encodeURIComponent(id), { requestId: 'h', expectedRevision: 0, hint: HINT })).status).toBe(202);
    const history = await vi.waitFor(async () => {
      const turns = await turnHistoryRepository.getTurnHistory(id);
      expect(turns).toHaveLength(2);
      return turns;
    });
    expect(history[1].lastAction?.actionAttempt).toBe('Heal Pip with a soothing spell');
  });

  it('answers no riddle, even when the hint names the answer', async () => {
    const turnId = await seed('hint-riddle');
    riddleRepository.activate({
      sessionId: 'hint-riddle', sourceTurnId: turnId, sourceTurnNumber: 1, prompt: 'What has keys but opens no locks?',
      canonicalAnswer: 'a piano', aliases: ['piano'], wrongAnswers: [], answerKnown: true, source: 'narration',
    });
    hintedWith(async () => ({ choices: [idea('Answer: a piano'), idea('A piano', { riddleAnswer: 'a piano', riddleCorrect: true }), idea('Bless Pip')], degraded: false }));
    expect((await postAiTurn('hint-riddle', { requestId: 'h', expectedRevision: 0, hint: 'answer the riddle with a piano' })).status).toBe(202);
    expect((await settled('hint-riddle', 1)).lastAction?.actionAttempt).toBe('Bless Pip');
    expect(riddleRepository.getActive('hint-riddle')?.canonicalAnswer).toBe('a piano');
  });

  it('meets no scene goal, even when the hint asks to win', async () => {
    await seed('hint-goal');
    getDb().prepare("UPDATE sessions SET adventure_format = 'one_evening', adventure_status = 'active', adventure_arc = ? WHERE id = 'hint-goal'").run(serializeArc({ ...createInitialArc(), sceneGoal: { text: 'Beat the goblin boss', setAtCount: 0 } }));
    hintedWith(async () => ({ choices: [idea('Bring down the goblin boss')], degraded: false }));
    mockGenerateTurn.mockResolvedValue({ ...FIXED_NARRATION_OUTPUT, sceneGoalAttempted: true, sceneGoalAchieved: true });
    expect((await postAiTurn('hint-goal', { requestId: 'h', expectedRevision: 0, hint: 'finish the boss' })).status).toBe(202);
    const turn = await settled('hint-goal', 1);
    expect(turn.lastAction?.actionAttempt).toBe('Bring down the goblin boss');
    const goal = (await sessionRepository.getSession('hint-goal'))?.adventure?.sceneGoal;
    expect(goal?.text).toBe('Beat the goblin boss');
    expect(goal?.done).toBeFalsy();
  });

  it('refuses a hint over the limit, and a replay with another hint', async () => {
    await seed('hint-limits');
    expect((await postAiTurn('hint-limits', { expectedRevision: 0, hint: 'x'.repeat(201) })).status).toBe(400);
    hintedWith(async () => ({ choices: [idea('Heal Pip')], degraded: false }));
    expect((await postAiTurn('hint-limits', { requestId: 'same', expectedRevision: 0, hint: HINT })).status).toBe(202);
    await settled('hint-limits', 1);
    const other = await postAiTurn('hint-limits', { requestId: 'same', expectedRevision: 0, hint: 'something else' });
    expect(other.status).toBe(409);
    const same = await postAiTurn('hint-limits', { requestId: 'same', expectedRevision: 0, hint: HINT });
    expect(await same.json()).toMatchObject({ replayed: true });
  });
});
