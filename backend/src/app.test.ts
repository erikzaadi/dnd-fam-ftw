import type { AddressInfo } from 'net';
import type { Server } from 'http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { getConfig } from './config/env.js';
import { turnHistoryRepository } from './repositories/turnHistoryRepository.js';
import { broadcastUpdate } from './realtime/sessionEvents.js';
import { cleanupIntegrationEnvironment, insertSessionState, makeTestSession, setupIntegrationEnvironment, type IntegrationTestPaths } from './tests/integration/testSessionFixtures.js';

describe('response compression', () => {
  let paths: IntegrationTestPaths;
  let server: Server;
  let base: string;
  const session = makeTestSession({ id: 'compressed' });

  beforeAll(async () => {
    paths = setupIntegrationEnvironment('response-compression');
    await insertSessionState(session);
    await turnHistoryRepository.addTurnResult(session.id, {
      narration: 'The dragon yawns. '.repeat(200), choices: [], imagePrompt: null, imageSuggested: false,
    }, null);
    server = createApp({ config: getConfig(), hasCloudAI: false, isProduction: false }).listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    cleanupIntegrationEnvironment(paths);
  });

  it('gzips JSON', async () => {
    const res = await fetch(`${base}/session/${session.id}/history`, { headers: { 'Accept-Encoding': 'gzip' } });
    expect(res.headers.get('content-encoding')).toBe('gzip');
    expect((await res.json())[0].narration).toContain('The dragon yawns.');
  });

  it('sends live events one by one, uncompressed', async () => {
    const res = await fetch(`${base}/session/${session.id}/events`, { headers: { 'Accept-Encoding': 'gzip' } });
    expect(res.headers.get('content-encoding')).toBeNull();
    const reader = res.body!.getReader();
    const next = async () => new TextDecoder().decode((await reader.read()).value);
    expect(await next()).toContain('"connected"');
    broadcastUpdate(session.id, 'narration_chunk', { text: 'one' });
    expect(await next()).toContain('"one"');
    broadcastUpdate(session.id, 'narration_chunk', { text: 'two' });
    expect(await next()).toContain('"two"');
    await reader.cancel();
  });
});
