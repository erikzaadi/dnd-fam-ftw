import type { AddressInfo } from 'net';
import type { Server } from 'http';
import express from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createStatSuggestionRouter } from '../../routes/statSuggestionRoutes.js';
import { createTurnRouter } from '../../routes/turnRoutes.js';
import { turnHistoryRepository } from '../../repositories/turnHistoryRepository.js';
import type { FreeActionPreview, SessionSnapshot } from '../../types.js';
import { resetMockNarrationProvider } from './mockNarrationProvider.js';
import { cleanupIntegrationEnvironment, insertSessionState, makeTestSession, setupIntegrationEnvironment, type IntegrationTestPaths } from './testSessionFixtures.js';

// A typed action's target starts from the adventure difficulty; the preview model may
// move it by up to four, and the confirmed turn rolls against the previewed target.

const { mockCreateCompletion } = vi.hoisted(() => ({ mockCreateCompletion: vi.fn() }));

vi.mock('../../providers/ai/AiProviderFactory.js', async () => {
  const { createMockNarrationProvider } = await import('./mockNarrationProvider.js');
  return {
    createNarrationProvider: vi.fn(() => createMockNarrationProvider()),
    createChatClientForTier: vi.fn(() => ({
      client: { chat: { completions: { create: mockCreateCompletion } } },
      model: 'mock-chat',
    })),
  };
});

let paths: IntegrationTestPaths;
let server: Server;
let baseUrl: string;

const ACTION = 'I attack the dragon with my axe';

const modelReplies = (target: unknown) => mockCreateCompletion.mockResolvedValue({
  choices: [{ message: { content: JSON.stringify({ action: ACTION, stat: 'might', target, narration: 'Pip swings at the dragon.' }) } }],
});

const seed = async (id: string, difficulty: string): Promise<void> => {
  await insertSessionState(makeTestSession({ id, difficulty, party: [makeTestSession().party[0]], activeCharacterId: 'char-pip' }));
};

const preview = async (sessionId: string): Promise<FreeActionPreview> => {
  const res = await fetch(`${baseUrl}/session/${sessionId}/preview-action`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: ACTION }),
  });
  expect(res.status).toBe(200);
  return await res.json() as FreeActionPreview;
};

beforeAll(async () => {
  paths = setupIntegrationEnvironment('preview-target');
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.namespaceId = 'local';
    req.userEmail = null;
    next();
  });
  app.use(createStatSuggestionRouter());
  app.use(createTurnRouter());
  await new Promise<void>(resolve => {
    server = app.listen(0, () => resolve());
  });
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

beforeEach(() => {
  resetMockNarrationProvider();
  mockCreateCompletion.mockReset();
});

afterAll(async () => {
  await new Promise<void>(resolve => server.close(() => resolve()));
  cleanupIntegrationEnvironment(paths);
});

describe('typed action targets', () => {
  it('uses the adventure difficulty when the model gives no target', async () => {
    modelReplies(null);
    await seed('target-hard', 'hard');
    expect(await preview('target-hard')).toMatchObject({ difficulty: 'hard' });
    expect(mockCreateCompletion.mock.calls[0][0].messages[0].content).toContain('A typical action in this hard adventure needs 16');

    await seed('target-easy', 'easy');
    expect(await preview('target-easy')).toMatchObject({ difficulty: 'easy' });
  });

  it('clamps a model target outside the band', async () => {
    modelReplies(30);
    await seed('target-clamped', 'hard');
    expect(await preview('target-clamped')).toMatchObject({ difficulty: 'hard', difficultyValue: 20 });

    modelReplies(-5);
    await seed('target-clamped-easy', 'easy');
    expect(await preview('target-clamped-easy')).toMatchObject({ difficulty: 'easy', difficultyValue: 4 });
  });

  it('rolls the confirmed turn against the previewed target', async () => {
    modelReplies(15);
    await seed('target-confirmed', 'normal');
    const body = await preview('target-confirmed');
    expect(body).toMatchObject({ difficulty: 'hard', difficultyValue: 15 });

    const accepted = await fetch(`${baseUrl}/session/target-confirmed/action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: body.originalAction, statUsed: body.stat, previewId: body.previewId, requestId: 'target-confirmed-1' }),
    });
    expect(accepted.status).toBe(202);
    await vi.waitFor(async () => {
      const snapshot = await (await fetch(`${baseUrl}/session/target-confirmed/snapshot`)).json() as SessionSnapshot;
      expect(snapshot.activeOperation).toBeNull();
    });
    const history = await turnHistoryRepository.getTurnHistory('target-confirmed');
    expect(history.at(-1)?.lastAction?.actionResult.difficultyTarget).toBe(15);
  });
});
