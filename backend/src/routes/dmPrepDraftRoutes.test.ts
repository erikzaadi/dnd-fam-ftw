import type { AddressInfo } from 'net';
import type { Server } from 'http';
import express from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetConfigForTests } from '../config/env.js';
import { runWithUsageContext } from '../lib/usageContext.js';
import { accountService } from '../services/accountService.js';
import { StorySummaryService } from '../services/storySummaryService.js';
import { createUsageContext } from '../services/usageAttribution.js';
import { cleanupIntegrationEnvironment, setupIntegrationEnvironment, type IntegrationTestPaths } from '../tests/integration/testSessionFixtures.js';
import { createDmPrepDraftRouter } from './dmPrepDraftRoutes.js';

// Admission when the budget is spent is covered in paidRoutes.test.ts.

let paths: IntegrationTestPaths;
let server: Server;
let baseUrl: string;

beforeAll(async () => {
  paths = setupIntegrationEnvironment('dm-prep-draft');
  resetConfigForTests();
  const { userId, namespaceId } = accountService.createUser('dm-prep-draft@example.com', 'Draft');
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.namespaceId = namespaceId;
    runWithUsageContext(createUsageContext(namespaceId, userId), next);
  });
  app.use(createDmPrepDraftRouter());
  await new Promise<void>(resolve => {
    server = app.listen(0, () => resolve());
  });
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

beforeEach(() => {
  vi.restoreAllMocks();
});

afterAll(() => {
  server.close();
  cleanupIntegrationEnvironment(paths);
  resetConfigForTests();
});

const draft = (body: unknown) => fetch(`${baseUrl}/dm-prep/draft`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

describe('POST /dm-prep/draft', () => {
  it('passes the answers, checked seeds and only on, and answers the draft', async () => {
    const spy = vi.spyOn(StorySummaryService, 'draftCampaignBrief').mockResolvedValue({ brief: 'VILLAIN: Clangor', seeds: null });
    const goodSeed = { name: 'Belfry Ambush', triggerHint: 'in the tower', enemies: [{ name: 'Clangor', role: 'boss' }] };
    const res = await draft({
      adventureFormat: 'long_lived',
      answers: { VILLAIN: 'Clangor' },
      seeds: [goodSeed, { name: 'No enemies' }],
      only: ['VILLAIN', 'ENCOUNTER_SEEDS'],
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ brief: 'VILLAIN: Clangor', seeds: null });
    expect(spy).toHaveBeenCalledWith(expect.objectContaining({
      adventureFormat: 'long_lived',
      answers: { VILLAIN: 'Clangor' },
      seeds: [expect.objectContaining({ name: 'Belfry Ambush' })],
      only: ['VILLAIN', 'ENCOUNTER_SEEDS'],
    }));
  });

  it('refuses unknown sections and parts', async () => {
    expect((await draft({ answers: { VILLAINS: 'x' } })).status).toBe(400);
    expect((await draft({ only: ['EVERYTHING'] })).status).toBe(400);
  });

  it('answers 502 when nothing could be drafted', async () => {
    vi.spyOn(StorySummaryService, 'draftCampaignBrief').mockResolvedValue(null);
    expect((await draft({})).status).toBe(502);
  });
});
