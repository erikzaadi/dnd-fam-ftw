import type { AddressInfo } from 'net';
import type { Server } from 'http';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createDmPrepRouter } from './dmPrepRoutes.js';

// The check is free: no provider client is ever made, and no adventure is needed.
const providerCalls = vi.hoisted(() => vi.fn());
vi.mock('../providers/ai/AiProviderFactory.js', () => {
  const refuse = (name: string) => (...args: unknown[]) => {
    providerCalls(name, ...args);
    throw new Error('the DM Prep check must not call the AI provider');
  };
  return {
    createNarrationProvider: refuse('createNarrationProvider'),
    createChatClientForTier: refuse('createChatClientForTier'),
    createImageProvider: refuse('createImageProvider'),
  };
});

let server: Server;
let baseUrl: string;

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use(createDmPrepRouter());
  await new Promise<void>(resolve => {
    server = app.listen(0, () => resolve());
  });
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server.close();
});

const check = (body: unknown) => fetch(`${baseUrl}/dm-prep/check`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

describe('POST /dm-prep/check', () => {
  it('answers what the brief holds without calling the AI provider', async () => {
    const seeds = [{ name: 'Belfry Ambush', triggerHint: 'in the tower', enemies: [{ name: 'Clangor', role: 'boss' }], minLevel: 2 }];
    const res = await check({ dmPrep: `PREMISE: Bells.\nVILLAIN: Clangor.\nENCOUNTER_SEEDS:\n${JSON.stringify(seeds)}`, adventureFormat: 'one_evening' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      sections: ['PREMISE', 'VILLAIN'],
      hasSeedBlock: true,
      seeds: [{ name: 'Belfry Ambush', enemyCount: 1, roles: ['boss'], minLevel: 2 }],
      skippedSeeds: [],
      gates: [],
      warnings: ['Stage and minLevel only matter in long-lived adventures.'],
    });
    expect(providerCalls).not.toHaveBeenCalled();
  });

  it('refuses a body without DM Prep or with an unknown format', async () => {
    expect((await check({})).status).toBe(400);
    expect((await check({ dmPrep: 'x', adventureFormat: 'weekend' })).status).toBe(400);
  });
});
