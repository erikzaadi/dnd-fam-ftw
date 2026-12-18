import type { AddressInfo } from 'net';
import type { Server } from 'http';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { getDb } from '../../persistence/database.js';
import { createCharacterRouter } from '../../routes/characterRoutes.js';
import { sessionRepository } from '../../repositories/sessionRepository.js';
import { cleanupIntegrationEnvironment, insertSessionState, makeTestSession, setupIntegrationEnvironment, type IntegrationTestPaths } from './testSessionFixtures.js';

vi.mock('../../providers/ai/AiProviderFactory.js', () => ({
  createNarrationProvider: vi.fn(),
  createChatClientForTier: vi.fn(() => {
    throw new Error('no provider in tests');
  }),
}));

let paths: IntegrationTestPaths;
let server: Server;
let baseUrl: string;

const heroData = { name: 'Pip', class: 'Rogue', species: 'Halfling', quirk: 'Always hungry', stats: { might: 2, magic: 1, mischief: 4 } };

const create = (body: Record<string, unknown>) => fetch(`${baseUrl}/character/create`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

const setProgress = (characterId: string, level: number, xp: number) => {
  getDb().prepare('UPDATE characters SET level = ?, xp = ? WHERE id = ?').run(level, xp, characterId);
};

beforeAll(async () => {
  paths = setupIntegrationEnvironment('hero-import');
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

  // The source adventure with a seasoned hero, and the new adventure to import into.
  await insertSessionState(makeTestSession({ id: 'import-source' }));
  setProgress('char-pip', 4, 700);
  await insertSessionState(makeTestSession({ id: 'import-target', party: [], activeCharacterId: '' }));
  await insertSessionState(makeTestSession({ id: 'import-long-lived', party: [], activeCharacterId: '' }));
  getDb().prepare("UPDATE sessions SET adventure_format = 'long_lived' WHERE id = 'import-long-lived'").run();
  await insertSessionState(makeTestSession({ id: 'import-evening', party: [], activeCharacterId: '' }));
  getDb().prepare("UPDATE sessions SET adventure_format = 'one_evening' WHERE id = 'import-evening'").run();
  // A hero in another realm.
  await insertSessionState(makeTestSession({
    id: 'import-other-realm',
    party: [{ ...makeTestSession().party[0], id: 'char-elsewhere' }],
    activeCharacterId: 'char-elsewhere',
  }));
  setProgress('char-elsewhere', 6, 1600);
  getDb().prepare("UPDATE sessions SET namespace_id = 'other-realm' WHERE id = 'import-other-realm'").run();
});

afterAll(async () => {
  await new Promise<void>(resolve => server.close(() => resolve()));
  cleanupIntegrationEnvironment(paths);
});

const storedHero = async (id: string) => (await sessionRepository.getSession('import-target'))?.party.find(hero => hero.id === id);

describe('hero import keeps level and XP', () => {
  it('copies level and XP from the source hero', async () => {
    const res = await create({ sessionId: 'import-target', characterData: { ...heroData, history: 'Saved the bakery' }, sourceCharacterId: 'char-pip' });
    expect(res.status).toBe(200);
    const hero = await res.json() as { id: string };
    expect(await storedHero(hero.id)).toMatchObject({ level: 4, xp: 700, history: 'Saved the bakery' });
  });

  it('ignores level and XP sent by the client', async () => {
    const imported = await create({ sessionId: 'import-target', characterData: { ...heroData, level: 10, xp: 9999 }, sourceCharacterId: 'char-pip' });
    expect(await storedHero((await imported.json() as { id: string }).id)).toMatchObject({ level: 4, xp: 700 });

    const fresh = await create({ sessionId: 'import-target', characterData: { ...heroData, level: 10, xp: 9999 } });
    expect(fresh.status).toBe(200);
    expect(await storedHero((await fresh.json() as { id: string }).id)).toMatchObject({ level: 1, xp: 0 });
  });

  it('gives an imported hero the max HP its level earned in a long-lived adventure only', async () => {
    const intoLongLived = await create({ sessionId: 'import-long-lived', characterData: heroData, sourceCharacterId: 'char-pip' });
    const longLivedId = (await intoLongLived.json() as { id: string }).id;
    const longLivedHero = (await sessionRepository.getSession('import-long-lived'))?.party.find(hero => hero.id === longLivedId);
    // A level 4 Rogue: 10 + 2 for each of the 3 levels gained.
    expect(longLivedHero).toMatchObject({ level: 4, max_hp: 16, hp: 16 });

    const intoEvening = await create({ sessionId: 'import-evening', characterData: heroData, sourceCharacterId: 'char-pip' });
    const eveningId = (await intoEvening.json() as { id: string }).id;
    const eveningHero = (await sessionRepository.getSession('import-evening'))?.party.find(hero => hero.id === eveningId);
    expect(eveningHero).toMatchObject({ level: 4, max_hp: 10, hp: 10 });
  });

  it('refuses a source hero from another realm or one that does not exist', async () => {
    const before = (await sessionRepository.getSession('import-target'))?.party.length;
    for (const sourceCharacterId of ['char-elsewhere', 'char-missing']) {
      const res = await create({ sessionId: 'import-target', characterData: heroData, sourceCharacterId });
      expect(res.status).toBe(404);
    }
    expect((await sessionRepository.getSession('import-target'))?.party.length).toBe(before);
  });

  it('copies traits and a pending trait offer from the source hero, never from the client', async () => {
    const traits = [{ name: 'Snack Sense', description: 'Always finds the pantry.', support: true, level: 3 }];
    const traitOffer = { level: 6, options: [{ name: 'Light Step', description: 'Hard to hear coming.' }] };
    getDb().prepare('UPDATE characters SET traits = ?, trait_offer = ? WHERE id = ?').run(JSON.stringify(traits), JSON.stringify(traitOffer), 'char-pip');
    const clientTraits = { traits: [{ name: 'Cheat', description: 'Sent by the client.' }] };

    const imported = await create({ sessionId: 'import-target', characterData: { ...heroData, ...clientTraits }, sourceCharacterId: 'char-pip' });
    expect(await storedHero((await imported.json() as { id: string }).id)).toMatchObject({ traits, traitOffer });

    const fresh = await create({ sessionId: 'import-target', characterData: { ...heroData, ...clientTraits } });
    expect(fresh.status).toBe(200);
    const freshHero = await storedHero((await fresh.json() as { id: string }).id);
    expect(freshHero).toBeDefined();
    expect(freshHero?.traits).toBeUndefined();
    expect(freshHero?.traitOffer).toBeUndefined();
  });
});

describe('hero import keeps the fixed look', () => {
  it('copies the look while species and class match, and never takes one from the client', async () => {
    getDb().prepare('UPDATE characters SET appearance = ? WHERE id = ?').run('small halfling in a mustard coat', 'char-pip');

    const same = await create({ sessionId: 'import-target', characterData: { ...heroData, appearance: 'sent by the client' }, sourceCharacterId: 'char-pip' });
    expect((await storedHero((await same.json() as { id: string }).id))?.appearance).toBe('small halfling in a mustard coat');

    const changed = await create({ sessionId: 'import-target', characterData: { ...heroData, species: 'Gnome' }, sourceCharacterId: 'char-pip' });
    expect((await storedHero((await changed.json() as { id: string }).id))?.appearance).toBeUndefined();

    const fresh = await create({ sessionId: 'import-target', characterData: { ...heroData, appearance: 'sent by the client' } });
    expect((await storedHero((await fresh.json() as { id: string }).id))?.appearance).toBeUndefined();
  });
});
