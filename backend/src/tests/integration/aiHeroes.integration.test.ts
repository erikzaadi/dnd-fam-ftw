import type { AddressInfo } from 'net';
import type { Server } from 'http';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { getDb } from '../../persistence/database.js';
import { createCharacterRouter } from '../../routes/characterRoutes.js';
import { characterRepository } from '../../repositories/characterRepository.js';
import { sessionRepository } from '../../repositories/sessionRepository.js';
import { acceptSessionOperation } from '../../services/sessionOperationService.js';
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

const heroData = { name: 'Bramble', class: 'Cleric', species: 'Gnome', quirk: 'Hums lullabies', stats: { might: 1, magic: 4, mischief: 2 } };

const post = (path: string, body: Record<string, unknown>) => fetch(`${baseUrl}${path}`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

const edit = (sessionId: string, characterId: string, characterData: Record<string, unknown>) => fetch(`${baseUrl}/character/${characterId}`, {
  method: 'PUT',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ sessionId, characterData }),
});

const party = async (sessionId: string) => (await sessionRepository.getSession(sessionId))!.party;
const hero = async (sessionId: string, id: string) => (await party(sessionId)).find(candidate => candidate.id === id);

// Two family heroes (Pip and Zara), with ids local to the adventure.
const insertAdventure = async (id: string, overrides: Parameters<typeof makeTestSession>[0] = {}) => {
  const base = makeTestSession();
  await insertSessionState(makeTestSession({ id, party: base.party.map(member => ({ ...member, id: `${member.id}-${id}` })), activeCharacterId: `char-pip-${id}`, ...overrides }));
};

beforeAll(async () => {
  paths = setupIntegrationEnvironment('ai-heroes');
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
});

afterAll(async () => {
  await new Promise<void>(resolve => server.close(() => resolve()));
  cleanupIntegrationEnvironment(paths);
});

describe('AI heroes: who plays a hero', () => {
  it('loads existing heroes as family heroes, with no role', async () => {
    await insertAdventure('ai-existing');
    const heroes = await party('ai-existing');
    expect(heroes).toHaveLength(2);
    for (const member of heroes) {
      expect(member.playedBy).toBeUndefined();
      expect(member.aiRole).toBeUndefined();
    }
    expect(getDb().prepare("SELECT played_by, ai_role FROM characters WHERE sessionId = 'ai-existing'").all())
      .toEqual([{ played_by: 'family', ai_role: null }, { played_by: 'family', ai_role: null }]);
  });

  it('creates an AI hero with a role, kept across a reload', async () => {
    await insertAdventure('ai-create');
    const res = await post('/character/create', { sessionId: 'ai-create', characterData: { ...heroData, playedBy: 'ai', aiRole: 'healer' } });
    expect(res.status).toBe(200);
    const created = await res.json() as { id: string; playedBy?: string; aiRole?: string };
    expect(created).toMatchObject({ playedBy: 'ai', aiRole: 'healer' });
    expect(await hero('ai-create', created.id)).toMatchObject({ playedBy: 'ai', aiRole: 'healer' });
  });

  it('gives an AI hero with no role the helper role, and drops a family hero\'s role', async () => {
    await insertAdventure('ai-roles');
    const noRole = await (await post('/character/create', { sessionId: 'ai-roles', characterData: { ...heroData, playedBy: 'ai' } })).json() as { id: string };
    expect(await hero('ai-roles', noRole.id)).toMatchObject({ playedBy: 'ai', aiRole: 'helper' });

    const family = await (await post('/character/create', { sessionId: 'ai-roles', characterData: { ...heroData, playedBy: 'family', aiRole: 'tank' } })).json() as { id: string };
    const stored = await hero('ai-roles', family.id);
    expect(stored?.playedBy).toBeUndefined();
    expect(stored?.aiRole).toBeUndefined();
  });

  it('refuses an unknown role or player', async () => {
    await insertAdventure('ai-invalid');
    const badRole = await post('/character/create', { sessionId: 'ai-invalid', characterData: { ...heroData, playedBy: 'ai', aiRole: 'wizard' } });
    expect(badRole.status).toBe(400);
    const badPlayer = await post('/character/create', { sessionId: 'ai-invalid', characterData: { ...heroData, playedBy: 'robot' } });
    expect(badPlayer.status).toBe(400);
    expect(await party('ai-invalid')).toHaveLength(2);
  });

  it('switches a hero to the AI and back with an edit, and keeps the choice when an edit leaves it out', async () => {
    await insertAdventure('ai-edit');
    const zaraId = 'char-zara-ai-edit';
    const toAi = await edit('ai-edit', zaraId, { ...heroData, name: 'Zara', playedBy: 'ai', aiRole: 'tank' });
    expect(toAi.status).toBe(200);
    expect(await hero('ai-edit', zaraId)).toMatchObject({ name: 'Zara', playedBy: 'ai', aiRole: 'tank' });

    const renamed = await edit('ai-edit', zaraId, { ...heroData, name: 'Zara the Wall' });
    expect(renamed.status).toBe(200);
    expect(await hero('ai-edit', zaraId)).toMatchObject({ name: 'Zara the Wall', playedBy: 'ai', aiRole: 'tank' });

    const back = await edit('ai-edit', zaraId, { ...heroData, name: 'Zara the Wall', playedBy: 'family' });
    expect(back.status).toBe(200);
    const stored = await hero('ai-edit', zaraId);
    expect(stored?.playedBy).toBeUndefined();
    expect(stored?.aiRole).toBeUndefined();
  });

  it('keeps the portrait when an edit only switches who plays the hero, even with pictures off', async () => {
    await insertAdventure('ai-portrait');
    const zaraId = 'char-zara-ai-portrait';
    characterRepository.updateAvatar(zaraId, '/images/zara-portrait.png', 'a portrait', 'zara-portrait.png', 'local');
    const zara = (await hero('ai-portrait', zaraId))!;
    const fields = { name: zara.name, class: zara.class, species: zara.species, quirk: zara.quirk, stats: zara.stats };

    const toAi = await edit('ai-portrait', zaraId, { ...fields, playedBy: 'ai', aiRole: 'helper' });
    expect(toAi.status).toBe(200);
    expect(await hero('ai-portrait', zaraId)).toMatchObject({ playedBy: 'ai', avatarUrl: '/images/zara-portrait.png' });

    // Any other edit with pictures off still swaps the portrait for initials, as before.
    const renamed = await edit('ai-portrait', zaraId, { ...fields, name: 'Zara the Kind' });
    expect(renamed.status).toBe(200);
    expect((await hero('ai-portrait', zaraId))?.avatarUrl).not.toBe('/images/zara-portrait.png');
  });

  it('keeps an AI hero as it is through a turn written over the party', async () => {
    await insertAdventure('ai-turn');
    await edit('ai-turn', 'char-zara-ai-turn', { ...heroData, name: 'Zara', playedBy: 'ai', aiRole: 'healer' });
    const session = (await sessionRepository.getSession('ai-turn'))!;
    // A gameplay snapshot computed from a party without the fields must not reset them.
    sessionRepository.writeGameplayStateSync('ai-turn', { ...session, party: session.party.map(({ playedBy: _p, aiRole: _r, ...member }) => ({ ...member, hp: 3 })) });
    expect(await hero('ai-turn', 'char-zara-ai-turn')).toMatchObject({ hp: 3, playedBy: 'ai', aiRole: 'healer' });
  });

  it('refuses switching an AI hero while an action is being resolved', async () => {
    await insertAdventure('ai-busy');
    const accepted = acceptSessionOperation({ sessionId: 'ai-busy', namespaceId: 'local', kind: 'action', payload: { action: 'x' } });
    expect(accepted.type).toBe('accepted');
    const res = await edit('ai-busy', 'char-zara-ai-busy', { ...heroData, name: 'Zara', playedBy: 'ai', aiRole: 'healer' });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: 'operation_in_progress' });
    expect((await hero('ai-busy', 'char-zara-ai-busy'))?.playedBy).toBeUndefined();
  });
});

describe('AI heroes: a party keeps a family hero', () => {
  it('refuses switching the last family hero to the AI', async () => {
    await insertAdventure('ai-last');
    expect((await edit('ai-last', 'char-zara-ai-last', { ...heroData, name: 'Zara', playedBy: 'ai', aiRole: 'helper' })).status).toBe(200);
    const res = await edit('ai-last', 'char-pip-ai-last', { ...heroData, name: 'Pip', playedBy: 'ai', aiRole: 'tank' });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ error: 'needs_family_hero' });
    expect((await hero('ai-last', 'char-pip-ai-last'))?.playedBy).toBeUndefined();
  });

  it('refuses an AI hero as the first hero of an empty party, and a party of only AI heroes', async () => {
    await insertAdventure('ai-empty', { party: [], activeCharacterId: '' });
    const first = await post('/character/create', { sessionId: 'ai-empty', characterData: { ...heroData, playedBy: 'ai', aiRole: 'healer' } });
    expect(first.status).toBe(409);
    expect(await first.json()).toMatchObject({ error: 'needs_family_hero' });

    const allAi = await post('/character/create-party', { sessionId: 'ai-empty', heroes: [{ ...heroData, playedBy: 'ai' }, { ...heroData, name: 'Moss', playedBy: 'ai' }] });
    expect(allAi.status).toBe(409);
    expect(await party('ai-empty')).toEqual([]);

    const mixed = await post('/character/create-party', { sessionId: 'ai-empty', heroes: [{ ...heroData, name: 'Pip' }, { ...heroData, playedBy: 'ai', aiRole: 'healer' }] });
    expect(mixed.status).toBe(200);
    expect((await party('ai-empty')).map(member => member.playedBy)).toEqual([undefined, 'ai']);
  });

  it('refuses removing the last family hero while an AI hero stays, and allows removing an AI hero', async () => {
    await insertAdventure('ai-delete');
    await edit('ai-delete', 'char-zara-ai-delete', { ...heroData, name: 'Zara', playedBy: 'ai', aiRole: 'healer' });

    const removeFamily = await fetch(`${baseUrl}/session/ai-delete/character/char-pip-ai-delete`, { method: 'DELETE' });
    expect(removeFamily.status).toBe(409);
    expect(await removeFamily.json()).toMatchObject({ error: 'needs_family_hero' });

    const removeAi = await fetch(`${baseUrl}/session/ai-delete/character/char-zara-ai-delete`, { method: 'DELETE' });
    expect(removeAi.status).toBe(200);
    expect((await party('ai-delete')).map(member => member.id)).toEqual(['char-pip-ai-delete']);
  });
});

describe('AI heroes: carried along', () => {
  it('copies who plays a hero when it is imported into another adventure', async () => {
    await insertAdventure('ai-source');
    await edit('ai-source', 'char-zara-ai-source', { ...heroData, name: 'Zara', playedBy: 'ai', aiRole: 'healer' });
    await insertAdventure('ai-target');

    // Character Assembly sends the hero as /characters/all lists it.
    const listed = (await characterRepository.listAllCharacters('local')).find(member => member.id === 'char-zara-ai-source');
    expect(listed).toMatchObject({ playedBy: 'ai', aiRole: 'healer' });
    const { id: _id, ...characterData } = listed!;
    const res = await post('/character/create', { sessionId: 'ai-target', characterData, sourceCharacterId: 'char-zara-ai-source' });
    expect(res.status).toBe(200);
    const imported = await res.json() as { id: string };
    expect(await hero('ai-target', imported.id)).toMatchObject({ playedBy: 'ai', aiRole: 'healer' });
  });
});
