import os from 'os';
import path from 'path';
import fs from 'fs';
import type { Server } from 'http';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { getDb, initializeDatabase } from '../persistence/database.js';
import { usageRepository } from '../repositories/usageRepository.js';
import type { McpPrincipal } from '../services/accessTokenService.js';
import { getEffectiveLimits, nextUtcReset } from '../services/usageLimitService.js';
import { admitPaidCall } from './admission.js';
import { resetMcpRateLimits } from './auth.js';
import { createPilot, insertSession, makeCallTool, setMcpTestEnv, startMcpServer } from './testHarness.js';

const DB_PATH = path.join(os.tmpdir(), `dnd-mcp-usage-test-${Date.now()}.sqlite`);

let server: Server;
let callTool: ReturnType<typeof makeCallTool>;
let pilot: ReturnType<typeof createPilot>;

type Usage = {
  tier: string;
  text: { used: number; limit: number | null };
  pictures: { used: number; limit: number | null };
  picturesPaused: boolean;
  adventures: { used: number; limit: number | null };
  resetsAt: string;
  connection: { used: number; limit: number };
};
type Response = Awaited<ReturnType<typeof callTool>>;
const structured = (response: Response) => response.body?.result?.structuredContent as Usage;
const getUsage = async () => structured(await callTool(pilot.secret, 'get_usage', {}));

const record = (kind: 'text' | 'image', count: number) => {
  for (let i = 0; i < count; i++) {
    usageRepository.recordProviderUsage({
      namespaceId: pilot.namespaceId, userId: null, ownerUserId: null, attribution: 'system', sessionId: null, kind, endpoint: '/test', model: null,
      inputTokens: null, outputTokens: null, ttsCharacters: null, imageCount: kind === 'image' ? 1 : null, success: true, estimatedCostUsd: 0.001,
    });
  }
};

const pilotPrincipal = (): McpPrincipal => ({
  grantId: pilot.tokenId, credential: { kind: 'pat', id: pilot.tokenId }, userId: pilot.userId, email: 'usage@example.com', namespaceId: pilot.namespaceId, scopes: ['adventures:read', 'adventures:play'], expiresAt: Date.now() + 60_000,
});

beforeAll(() => {
  setMcpTestEnv(DB_PATH);
  initializeDatabase();
  pilot = createPilot('usage@example.com', []);
  getDb().prepare("UPDATE namespaces SET tier = 'free' WHERE id = ?").run(pilot.namespaceId);
  insertSession('usage-1', pilot.namespaceId, 'Troll Bridge');
  const started = startMcpServer();
  server = started.server;
  callTool = makeCallTool(started.baseUrl);
});

beforeEach(() => {
  resetMcpRateLimits();
});

afterAll(() => {
  server?.close();
  fs.rmSync(DB_PATH, { force: true });
});

describe('get_usage', () => {
  it('shows the same numbers as the website\'s usage page, with a read-only connection', async () => {
    record('text', 3);
    const limits = getEffectiveLimits(pilot.namespaceId);
    const res = await callTool(pilot.secret, 'get_usage', {});
    expect(res.body?.result?.isError).toBeFalsy();
    expect(structured(res)).toEqual({
      tier: 'Adventurer',
      text: { used: 3, limit: limits.textCreditsPerDay },
      pictures: { used: 0, limit: limits.picturesPerDay },
      picturesPaused: false,
      adventures: { used: 1, limit: limits.maxSessions },
      resetsAt: nextUtcReset().toISOString(),
      connection: { used: 0, limit: 200 },
    });
    expect(res.body?.result?.content?.[0]?.text).toContain('Pictures: 20 of 20 left.');
  });

  it('counts this connection\'s assistant actions without adding to them', async () => {
    admitPaidCall(pilotPrincipal());
    admitPaidCall(pilotPrincipal());
    expect((await getUsage()).connection).toEqual({ used: 2, limit: 200 });
    expect((await getUsage()).connection).toEqual({ used: 2, limit: 200 });
  });

  it('shows pictures paused once the picture budget is used up', async () => {
    const limit = getEffectiveLimits(pilot.namespaceId).picturesPerDay!;
    record('image', limit);
    const usage = await getUsage();
    expect(usage.pictures).toEqual({ used: limit, limit });
    expect(usage.picturesPaused).toBe(true);
    expect((await callTool(pilot.secret, 'get_usage', {})).body?.result?.content?.[0]?.text).toContain('Pictures: paused for today.');
  });
});
