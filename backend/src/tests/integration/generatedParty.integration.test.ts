import type { AddressInfo } from 'net';
import type { Server } from 'http';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { GeneratedHero, GeneratedPartyResponse } from '@dnd-fam-ftw/shared';
import { getDb } from '../../persistence/database.js';
import { createCharacterRouter } from '../../routes/characterRoutes.js';
import { sessionRepository } from '../../repositories/sessionRepository.js';
import { cleanupIntegrationEnvironment, insertSessionState, makeTestSession, setupIntegrationEnvironment, type IntegrationTestPaths } from './testSessionFixtures.js';

// The campaign wizard's "Generate heroes for me" (#170): a previewed party is rolled
// without AI, and the same heroes are added to the new adventure.

vi.mock('../../providers/ai/AiProviderFactory.js', () => ({
  createNarrationProvider: vi.fn(),
  createChatClientForTier: vi.fn(() => {
    throw new Error('no provider in tests');
  }),
}));

let paths: IntegrationTestPaths;
let server: Server;
let baseUrl: string;

const roll = async (query = '') => {
  const res = await fetch(`${baseUrl}/characters/generated-party${query}`);
  return { status: res.status, body: await res.json() as GeneratedPartyResponse };
};

const createParty = (body: unknown) => fetch(`${baseUrl}/character/create-party`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

beforeAll(async () => {
  paths = setupIntegrationEnvironment('generated-party');
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.namespaceId = 'local';
    req.userEmail = null;
    next();
  });
  app.use(createCharacterRouter());
  await new Promise<void>(resolve => {
    server = app.listen(0, () => resolve());
  });
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  await insertSessionState(makeTestSession({ id: 'party-evening', party: [], activeCharacterId: '' }));
  getDb().prepare("UPDATE sessions SET adventure_format = 'one_evening' WHERE id = 'party-evening'").run();
  await insertSessionState(makeTestSession({ id: 'party-other-realm', party: [], activeCharacterId: '' }));
  getDb().prepare("UPDATE sessions SET namespace_id = 'other-realm' WHERE id = 'party-other-realm'").run();
});

afterAll(async () => {
  await new Promise<void>(resolve => server.close(() => resolve()));
  cleanupIntegrationEnvironment(paths);
});

describe('generated party preview', () => {
  it('rolls three heroes by default and the size asked for', async () => {
    expect((await roll()).body.heroes).toHaveLength(3);
    const four = await roll('?size=4');
    expect(four.status).toBe(200);
    expect(four.body.heroes).toHaveLength(4);
    expect(Object.keys(four.body.heroes[0]).sort()).toEqual(['class', 'name', 'quirk', 'species', 'stats']);
  });

  it('refuses a size outside 1 to 4', async () => {
    expect((await roll('?size=0')).status).toBe(400);
    expect((await roll('?size=5')).status).toBe(400);
    expect((await roll('?size=two')).status).toBe(400);
  });

  it('adds one AI hero with the role asked for on top of the family heroes', async () => {
    const healers = ['Cleric', 'Druid', 'Bard'];
    const tanks = ['Fighter', 'Paladin', 'Barbarian'];
    const healer = await roll('?size=4&aiRole=healer');
    expect(healer.status).toBe(200);
    expect(healer.body.heroes).toHaveLength(5);
    expect(healer.body.heroes.slice(0, 4).every(hero => hero.playedBy === undefined && hero.aiRole === undefined)).toBe(true);
    const aiHero = healer.body.heroes[4];
    expect(aiHero).toMatchObject({ playedBy: 'ai', aiRole: 'healer' });
    expect(healers).toContain(aiHero.class);
    expect(healer.body.heroes.slice(0, 4).map(hero => hero.name)).not.toContain(aiHero.name);
    expect(tanks).toContain((await roll('?size=1&aiRole=tank')).body.heroes[1].class);
  });

  it('refuses an unknown AI hero role', async () => {
    const res = await roll('?size=2&aiRole=wizard');
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ error: 'invalid_ai_role' });
  });
});

describe('adding a generated party to an adventure', () => {
  it('adds the previewed heroes at level 1 with their class starting HP, the first one active', async () => {
    const { heroes } = (await roll('?size=2')).body;
    const res = await createParty({ sessionId: 'party-evening', heroes });
    expect(res.status).toBe(200);
    const session = await sessionRepository.getSession('party-evening');
    expect(session?.party.map(hero => ({ name: hero.name, class: hero.class, species: hero.species, quirk: hero.quirk, stats: hero.stats }))).toEqual(heroes);
    for (const hero of session!.party) {
      expect(hero).toMatchObject({ level: 1, xp: 0, status: 'active' });
      expect(hero.max_hp).toBe(hero.class === 'Fighter' || hero.class === 'Paladin' || hero.class === 'Barbarian' ? 12 : 10);
      expect(hero.hp).toBe(hero.max_hp);
      expect(hero.avatarUrl).toBeTruthy();
    }
    expect(session?.activeCharacterId).toBe(session?.party[0].id);
  });

  it('ignores progress sent by the client', async () => {
    const hero: GeneratedHero & { level: number; xp: number } = { name: 'Pip', class: 'Rogue', species: 'Halfling', quirk: 'Always hungry', stats: { might: 2, magic: 1, mischief: 5 }, level: 9, xp: 5000 };
    expect((await createParty({ sessionId: 'party-evening', heroes: [hero] })).status).toBe(200);
    const stored = (await sessionRepository.getSession('party-evening'))?.party.find(member => member.name === 'Pip');
    expect(stored).toMatchObject({ level: 1, xp: 0 });
  });

  it('adds a rolled party with its AI hero, which the AI plays', async () => {
    await insertSessionState(makeTestSession({ id: 'party-with-ai', party: [], activeCharacterId: '' }));
    const { heroes } = (await roll('?size=4&aiRole=tank')).body;
    expect((await createParty({ sessionId: 'party-with-ai', heroes })).status).toBe(200);
    const party = (await sessionRepository.getSession('party-with-ai'))!.party;
    expect(party).toHaveLength(5);
    expect(party.filter(hero => hero.playedBy === 'ai').map(hero => hero.aiRole)).toEqual(['tank']);
  });

  it('refuses more than four family heroes or more than one AI hero', async () => {
    const hero = { name: 'Pip', class: 'Rogue', species: 'Halfling', quirk: '', stats: { might: 2, magic: 1, mischief: 5 } };
    const aiHero = { ...hero, playedBy: 'ai', aiRole: 'helper' };
    expect((await createParty({ sessionId: 'party-evening', heroes: [hero, hero, hero, aiHero, aiHero] })).status).toBe(400);
    expect((await createParty({ sessionId: 'party-evening', heroes: [hero, hero, hero, hero, hero] })).status).toBe(400);
  });

  it('refuses an empty or oversized party and an adventure in another realm', async () => {
    const hero = { name: 'Pip', class: 'Rogue', species: 'Halfling', quirk: '', stats: { might: 2, magic: 1, mischief: 5 } };
    expect((await createParty({ sessionId: 'party-evening', heroes: [] })).status).toBe(400);
    expect((await createParty({ sessionId: 'party-evening', heroes: [hero, hero, hero, hero, hero] })).status).toBe(400);
    expect((await createParty({ sessionId: 'party-other-realm', heroes: [hero] })).status).toBe(404);
  });
});
