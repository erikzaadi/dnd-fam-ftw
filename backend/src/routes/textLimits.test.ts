import type { AddressInfo } from 'net';
import type { Server } from 'http';
import express from 'express';
import { z } from 'zod';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { TEXT_LIMITS } from '@dnd-fam-ftw/shared';
import { resetConfigForTests } from '../config/env.js';
import { runWithUsageContext } from '../lib/usageContext.js';
import { sessionRepository } from '../repositories/sessionRepository.js';
import { accountService } from '../services/accountService.js';
import { createUsageContext } from '../services/usageAttribution.js';
import { createAdventureInput } from '../mcp/schemas.js';
import { cleanupIntegrationEnvironment, setupIntegrationEnvironment, type IntegrationTestPaths } from '../tests/integration/testSessionFixtures.js';
import { createGameRouter } from './gameRoutes.js';

// The website routes cap player-written text at the same lengths as MCP (#185).
// Limits apply to writes only: an adventure stored with longer text still loads and saves.

vi.mock('../services/sessionPreviewService.js', () => ({
  refreshDmPrepImageBriefAndPreview: vi.fn(),
  triggerPreviewRegen: vi.fn(),
}));
vi.mock('../services/adventureObjectiveService.js', async importOriginal => ({
  ...await importOriginal<typeof import('../services/adventureObjectiveService.js')>(),
  ensureEveningObjective: vi.fn(async () => undefined),
  refreshChapterPayoff: vi.fn(async () => undefined),
}));
vi.mock('../services/sessionNameService.js', () => ({
  generateSessionDisplayName: vi.fn(async () => 'Long Valley'),
}));

let paths: IntegrationTestPaths;
let server: Server;
let baseUrl: string;

beforeAll(async () => {
  paths = setupIntegrationEnvironment('text-limit-routes');
  resetConfigForTests();
  const { userId, namespaceId } = accountService.createUser('text-limits@example.com', 'Text Limits');
  const app = express();
  app.use(express.json({ limit: '200kb' }));
  app.use((req, _res, next) => {
    req.namespaceId = namespaceId;
    runWithUsageContext(createUsageContext(namespaceId, userId), next);
  });
  app.use(createGameRouter());
  await new Promise<void>(resolve => {
    server = app.listen(0, () => resolve());
  });
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server.close();
  cleanupIntegrationEnvironment(paths);
  resetConfigForTests();
});

const send = async (method: 'POST' | 'PATCH' | 'PUT', route: string, body: unknown) => {
  const res = await fetch(`${baseUrl}${route}`, {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() as Record<string, unknown> };
};

const tooLong = (limit: number) => 'x'.repeat(limit + 1);

const hero = (overrides: Record<string, unknown> = {}) => ({
  name: 'Pip',
  class: 'Rogue',
  species: 'Halfling',
  quirk: 'Hums while sneaking',
  stats: { might: 1, magic: 2, mischief: 5 },
  ...overrides,
});

const createSession = async () => {
  const res = await send('POST', '/session/create', { worldDescription: 'A village of bells', difficulty: 'normal', gameMode: 'balanced' });
  expect(res.status).toBe(200);
  return res.body.id as string;
};

describe('adventure text limits', () => {
  it('refuses an over-long world description or DM Prep on create', async () => {
    expect((await send('POST', '/session/create', { worldDescription: tooLong(TEXT_LIMITS.worldDescription) })).status).toBe(400);
    expect((await send('POST', '/session/create', { dmPrep: tooLong(TEXT_LIMITS.dmPrep) })).status).toBe(400);
  });

  it('accepts text at the limit', async () => {
    const res = await send('POST', '/session/create', { worldDescription: 'x'.repeat(TEXT_LIMITS.worldDescription) });
    expect(res.status).toBe(200);
  });

  it('only takes known difficulties and pacings', async () => {
    expect((await send('POST', '/session/create', { difficulty: 'impossible' })).status).toBe(400);
    const id = await createSession();
    expect((await send('PATCH', `/session/${id}`, { gameMode: 'turbo' })).status).toBe(400);
    expect((await send('PATCH', `/session/${id}`, { difficulty: 'medium' })).status).toBe(400);
    expect((await send('PATCH', `/session/${id}`, { difficulty: 'hard', gameMode: 'fast' })).status).toBe(200);
  });

  it('refuses an over-long edit and keeps the stored text', async () => {
    const id = await createSession();
    const res = await send('PATCH', `/session/${id}`, { worldDescription: tooLong(TEXT_LIMITS.worldDescription) });
    expect(res.status).toBe(400);
    expect((await sessionRepository.getSession(id))!.worldDescription).toBe('A village of bells');
  });

  it('still saves settings on an adventure stored with longer text', async () => {
    const id = await createSession();
    const longWorld = tooLong(TEXT_LIMITS.worldDescription);
    sessionRepository.patchSessionSync(id, { worldDescription: longWorld });
    const res = await send('PATCH', `/session/${id}`, { difficulty: 'easy' });
    expect(res.status).toBe(200);
    const stored = (await sessionRepository.getSession(id))!;
    expect(stored.worldDescription).toBe(longWorld);
    expect(stored.difficulty).toBe('easy');
  });
});

describe('hero text limits', () => {
  it.each([
    ['name', TEXT_LIMITS.heroName],
    ['class', TEXT_LIMITS.heroClass],
    ['species', TEXT_LIMITS.heroSpecies],
    ['quirk', TEXT_LIMITS.heroQuirk],
    ['gender', TEXT_LIMITS.heroGender],
    ['pronunciation', TEXT_LIMITS.heroPronunciation],
    ['history', TEXT_LIMITS.heroHistory],
  ])('refuses an over-long hero %s', async (field, limit) => {
    const sessionId = await createSession();
    const res = await send('POST', '/character/create', { sessionId, characterData: hero({ [field]: tooLong(limit) }) });
    expect(res.status).toBe(400);
    expect((await sessionRepository.getSession(sessionId))!.party).toHaveLength(0);
  });

  it('refuses an over-long hero in a generated party', async () => {
    const sessionId = await createSession();
    const res = await send('POST', '/character/create-party', { sessionId, heroes: [hero(), hero({ quirk: tooLong(TEXT_LIMITS.heroQuirk) })] });
    expect(res.status).toBe(400);
  });

  it('refuses over-long text when asking for suggested stats', async () => {
    expect((await send('POST', '/character/suggest-stats', { name: tooLong(TEXT_LIMITS.heroName) })).status).toBe(400);
  });

  it('matches the MCP hero limits', () => {
    const input = z.object(createAdventureInput);
    const heroes = (overrides: Record<string, unknown>) => [{ name: 'Pip', class: 'Rogue', species: 'Halfling', ...overrides }];
    expect(input.safeParse({ premise: 'A bell heist', requestId: 'request-0001', heroes: heroes({ name: 'x'.repeat(TEXT_LIMITS.heroName) }) }).success).toBe(true);
    expect(input.safeParse({ premise: 'A bell heist', requestId: 'request-0001', heroes: heroes({ name: tooLong(TEXT_LIMITS.heroName) }) }).success).toBe(false);
    expect(input.safeParse({ premise: 'A bell heist', requestId: 'request-0001', heroes: heroes({ quirk: tooLong(TEXT_LIMITS.heroQuirk) }) }).success).toBe(false);
  });
});
