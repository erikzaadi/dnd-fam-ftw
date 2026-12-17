import type { AddressInfo } from 'net';
import type { Server } from 'http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SessionSnapshot, TurnHistoryPage, TurnResult } from '@dnd-fam-ftw/shared';
import { createApp } from '../app.js';
import { getConfig } from '../config/env.js';
import { turnHistoryRepository } from '../repositories/turnHistoryRepository.js';
import { cleanupIntegrationEnvironment, insertSessionState, makeTestSession, setupIntegrationEnvironment, type IntegrationTestPaths } from '../tests/integration/testSessionFixtures.js';

describe('history in pages', () => {
  let paths: IntegrationTestPaths;
  let server: Server;
  let base: string;

  beforeAll(async () => {
    paths = setupIntegrationEnvironment('history-paging');
    await insertSessionState(makeTestSession({ id: 'long' }));
    await insertSessionState(makeTestSession({ id: 'other' }));
    const add = (sessionId: string, narration: string) => turnHistoryRepository.addTurnResult(sessionId, { narration, choices: [], imagePrompt: null, imageSuggested: false }, null);
    for (let i = 1; i <= 65; i++) {
      await add('long', `Turn ${i}`);
      await add('other', `Other ${i}`);
    }
    server = createApp({ config: getConfig(), hasCloudAI: false, isProduction: false }).listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/session/long`;
  });

  afterAll(async () => {
    await new Promise(resolve => server.close(resolve));
    cleanupIntegrationEnvironment(paths);
  });

  const get = async <T>(path: string): Promise<T> => (await fetch(base + path)).json() as Promise<T>;
  const narrations = (turns: TurnResult[]) => turns.map(turn => turn.narration);
  const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => `Turn ${from + i}`);

  it('walks back from the latest turns to the first, without gaps or turns of another adventure', async () => {
    const latest = await get<TurnHistoryPage>('/history?limit=30');
    expect(narrations(latest.turns)).toEqual(range(36, 65));
    expect(latest.olderCount).toBe(35);
    const middle = await get<TurnHistoryPage>(`/history?before=${latest.turns[0].id}`);
    expect(narrations(middle.turns)).toEqual(range(6, 35));
    expect(middle.olderCount).toBe(5);
    const first = await get<TurnHistoryPage>(`/history?limit=30&before=${middle.turns[0].id}`);
    expect(narrations(first.turns)).toEqual(range(1, 5));
    expect(first.olderCount).toBe(0);
    expect(await get<TurnHistoryPage>(`/history?limit=30&before=${first.turns[0].id}`)).toEqual({ turns: [], olderCount: 0 });
  });

  it('still sends every turn as a plain array without a query', async () => {
    expect(narrations(await get<TurnResult[]>('/history'))).toEqual(range(1, 65));
  });

  it('limits the snapshot only when asked', async () => {
    const limited = await get<SessionSnapshot>('/snapshot?historyLimit=30');
    expect(narrations(limited.history)).toEqual(range(36, 65));
    expect(limited.olderCount).toBe(35);
    const full = await get<SessionSnapshot>('/snapshot');
    expect(full.history).toHaveLength(65);
    expect(full.olderCount).toBe(0);
  });

  it('refuses a bad page', async () => {
    for (const path of ['/history?limit=0', '/history?limit=1000', '/history?before=abc', '/snapshot?historyLimit=-1']) {
      expect((await fetch(base + path)).status).toBe(400);
    }
  });
});
