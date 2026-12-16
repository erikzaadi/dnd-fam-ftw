import type { AddressInfo } from 'net';
import type { Server } from 'http';
import express from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetConfigForTests } from '../config/env.js';
import { runWithUsageContext } from '../lib/usageContext.js';
import { sessionRepository } from '../repositories/sessionRepository.js';
import { accountService } from '../services/accountService.js';
import { StorySummaryService } from '../services/storySummaryService.js';
import { createUsageContext } from '../services/usageAttribution.js';
import { cleanupIntegrationEnvironment, setupIntegrationEnvironment, type IntegrationTestPaths } from '../tests/integration/testSessionFixtures.js';
import type { EncounterSeed } from '../types.js';
import { createGameRouter } from './gameRoutes.js';

// Hand-written DM Prep (#145): an ENCOUNTER_SEEDS block is split off into stored seeds on
// create and on edit, as it is for an AI-written brief.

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
  generateSessionDisplayName: vi.fn(async () => 'Bell Valley'),
}));

const PROSE = 'PREMISE: A grumpy dragon stole every bell in Tinkerdale.\n\nVILLAIN: Clangor, a lonely dragon.';
const SEEDS = [{
  name: 'Belfry Ambush',
  triggerHint: 'when the party climbs the bell tower',
  enemies: [{ name: 'Clangor', role: 'boss', weaknesses: [{ label: 'lullaby', school: 'mind' }], avatarUrl: 'https://example.com/not-ours.png' }],
  areas: [{ label: 'Bell Loft', tags: ['high'] }],
}];
const withSeeds = (seeds: unknown = SEEDS) => `${PROSE}\n\nENCOUNTER_SEEDS:\n${JSON.stringify(seeds, null, 2)}`;

let paths: IntegrationTestPaths;
let server: Server;
let baseUrl: string;
let seedMedia: ReturnType<typeof vi.spyOn>;

beforeAll(async () => {
  paths = setupIntegrationEnvironment('dm-prep-routes');
  resetConfigForTests();
  const { userId, namespaceId } = accountService.createUser('dm-prep-routes@example.com', 'DM Prep');
  const app = express();
  app.use(express.json());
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

beforeEach(() => {
  seedMedia?.mockRestore();
  seedMedia = vi.spyOn(StorySummaryService, 'generateSeedMedia').mockImplementation(async seeds => seeds);
});

afterAll(() => {
  server.close();
  cleanupIntegrationEnvironment(paths);
  resetConfigForTests();
});

const send = async (method: 'POST' | 'PATCH', route: string, body: unknown) => {
  const res = await fetch(`${baseUrl}${route}`, {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() as Record<string, unknown> };
};

const create = async (dmPrep: string) => {
  const res = await send('POST', '/session/create', { worldDescription: 'A village of bells', dmPrep });
  expect(res.status).toBe(200);
  return (await sessionRepository.getSession(res.body.id as string))!;
};

describe('hand-written DM Prep on create', () => {
  it('stores the seeds and leaves the block out of DM Prep', async () => {
    const session = await create(withSeeds());
    expect(session.dmPrep).toBe(PROSE);
    expect(session.dmPrepEncounters).toHaveLength(1);
    expect(session.dmPrepEncounters![0]).toMatchObject({ name: 'Belfry Ambush', enemies: [{ name: 'Clangor', role: 'boss' }] });
    // Pictures are made by the game, never taken from the text.
    expect(session.dmPrepEncounters![0].enemies[0].avatarUrl).toBeUndefined();
    expect(seedMedia).toHaveBeenCalledWith(session.dmPrepEncounters, session.id, { keepExisting: true });
  });

  it('stores prose without a seed block as written', async () => {
    const session = await create(PROSE);
    expect(session.dmPrep).toBe(PROSE);
    expect(session.dmPrepEncounters).toBeUndefined();
  });

  it('keeps the whole text as prose when the seed JSON is broken', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const broken = `${PROSE}\n\nENCOUNTER_SEEDS:\n[{ "name": "Belfry Ambush", `;
    const session = await create(broken);
    expect(session.dmPrep).toBe(broken);
    expect(session.dmPrepEncounters).toBeUndefined();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('could not be read'));
    warn.mockRestore();
  });
});

describe('hand-written DM Prep on edit', () => {
  const seedsOf = async (id: string): Promise<EncounterSeed[] | undefined> => (await sessionRepository.getSession(id))?.dmPrepEncounters;

  it('replaces the seeds from a seed block and answers with the prose only', async () => {
    const session = await create(PROSE);
    const res = await send('PATCH', `/session/${session.id}`, { dmPrep: withSeeds() });
    expect(res.status).toBe(200);
    expect(res.body.dmPrep).toBe(PROSE);
    const stored = await sessionRepository.getSession(session.id);
    expect(stored!.dmPrep).toBe(PROSE);
    expect(stored!.dmPrepEncounters).toMatchObject([{ name: 'Belfry Ambush' }]);
  });

  it('keeps stored seeds and their pictures when the edit has prose only', async () => {
    const session = await create(withSeeds());
    sessionRepository.patchSessionSync(session.id, {
      dmPrepEncounters: [{ ...SEEDS[0], enemies: [{ name: 'Clangor', role: 'boss', avatarUrl: '/test-images/clangor.png' }] } as EncounterSeed],
    });
    const res = await send('PATCH', `/session/${session.id}`, { dmPrep: `${PROSE}\nTONE: cozy.` });
    expect(res.status).toBe(200);
    expect((await seedsOf(session.id))![0].enemies[0].avatarUrl).toBe('/test-images/clangor.png');
  });

  it('carries over pictures of enemies that keep their name', async () => {
    const session = await create(withSeeds());
    sessionRepository.patchSessionSync(session.id, {
      dmPrepEncounters: [{ ...SEEDS[0], enemies: [{ name: 'Clangor', role: 'boss', avatarUrl: '/test-images/clangor.png' }] } as EncounterSeed],
    });
    const renamed = [{ ...SEEDS[0], name: 'Belfry Showdown', enemies: [...SEEDS[0].enemies, { name: 'Tin Imp', role: 'minion' }] }];
    await send('PATCH', `/session/${session.id}`, { dmPrep: withSeeds(renamed) });
    const enemies = (await seedsOf(session.id))![0].enemies;
    expect(enemies.map(enemy => [enemy.name, enemy.avatarUrl])).toEqual([['Clangor', '/test-images/clangor.png'], ['Tin Imp', undefined]]);
  });

  it('keeps stored seeds and the whole text when the seed JSON is broken', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const session = await create(withSeeds());
    const broken = `${PROSE}\n\nENCOUNTER_SEEDS:\nnot json`;
    const res = await send('PATCH', `/session/${session.id}`, { dmPrep: broken });
    expect(res.body.dmPrep).toBe(broken);
    expect(await seedsOf(session.id)).toMatchObject([{ name: 'Belfry Ambush' }]);
    warn.mockRestore();
  });

  it('clears the seeds when DM Prep is cleared', async () => {
    const session = await create(withSeeds());
    await send('PATCH', `/session/${session.id}`, { dmPrep: '' });
    expect(await seedsOf(session.id)).toBeUndefined();
  });
});

describe('adventure format on create (#152)', () => {
  // The wizard picks the format: Advanced sends long_lived, Apprentice the chosen length.
  // DM Prep never forces one.
  const formatOf = async (body: Record<string, unknown>) => {
    const res = await send('POST', '/session/create', { worldDescription: 'A village of bells', ...body });
    expect(res.status).toBe(200);
    return (await sessionRepository.getSession(res.body.id as string))!.adventure?.format;
  };

  it('keeps one evening when DM Prep is sent with one_evening', async () => {
    expect(await formatOf({ dmPrep: PROSE, adventureFormat: 'one_evening' })).toBe('one_evening');
  });

  it('keeps long-lived when DM Prep is sent with long_lived', async () => {
    expect(await formatOf({ dmPrep: PROSE, adventureFormat: 'long_lived' })).toBe('long_lived');
  });
});

describe('reading DM Prep to edit in the wizard', () => {
  it('answers the prose with the stored seeds as one text, without pictures, and the revision', async () => {
    const session = await create(withSeeds());
    sessionRepository.patchSessionSync(session.id, {
      dmPrepEncounters: [{ ...SEEDS[0], enemies: [{ name: 'Clangor', role: 'boss', avatarUrl: '/test-images/clangor.png' }] } as EncounterSeed],
    });
    const res = await fetch(`${baseUrl}/session/${session.id}/dm-prep`);
    expect(res.status).toBe(200);
    const body = await res.json() as Record<string, unknown>;
    expect(body).toMatchObject({ finished: false, worldDescription: 'A village of bells', adventureFormat: 'one_evening', revision: (await sessionRepository.getSession(session.id))!.revision });
    expect(body.dmPrep).toBe(`${PROSE}\n\nENCOUNTER_SEEDS:\n${JSON.stringify([{ ...SEEDS[0], enemies: [{ name: 'Clangor', role: 'boss' }] }], null, 2)}`);
  });

  it('answers an empty text for an adventure without DM Prep', async () => {
    const session = await create('');
    const body = await (await fetch(`${baseUrl}/session/${session.id}/dm-prep`)).json() as Record<string, unknown>;
    expect(body.dmPrep).toBe('');
  });
});

