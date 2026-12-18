import type { AddressInfo } from 'net';
import type { Server } from 'http';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { levelForXp } from '@dnd-fam-ftw/shared';
import { createCharacterRouter } from '../../routes/characterRoutes.js';
import { getDb } from '../../persistence/database.js';
import { sessionRepository } from '../../repositories/sessionRepository.js';
import { cleanupIntegrationEnvironment, insertSessionState, makeTestSession, setupIntegrationEnvironment, type IntegrationTestPaths } from './testSessionFixtures.js';

let paths: IntegrationTestPaths;
let server: Server;
let baseUrl: string;

beforeAll(async () => {
  paths = setupIntegrationEnvironment('hero-edit');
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

const HERO_XP = 400;

const insertAdventure = async (id: string) => {
  const base = makeTestSession();
  await insertSessionState(makeTestSession({ id, party: base.party.map(hero => ({ ...hero, id: `${hero.id}-${id}` })), activeCharacterId: `char-pip-${id}` }));
  // The stored level follows the stored XP.
  getDb().prepare('UPDATE characters SET level = ?, xp = ? WHERE id = ?').run(levelForXp(HERO_XP), HERO_XP, `char-pip-${id}`);
};

const party = async (id: string) => (await sessionRepository.getSession(id))!.party;

const edit = (sessionId: string, characterId: string, characterData: Record<string, unknown>) => fetch(`${baseUrl}/character/${characterId}`, {
  method: 'PUT',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ sessionId, characterData }),
});

describe('hero edit', () => {
  it('ignores level, XP and other progression sent with an edit', async () => {
    await insertAdventure('edit-progress');
    const [pip] = await party('edit-progress');
    expect(pip.level).toBeGreaterThan(1);

    const res = await edit('edit-progress', pip.id, {
      name: 'Pip the Bold',
      class: pip.class,
      species: pip.species,
      quirk: 'Hums when nervous',
      stats: pip.stats,
      level: 10,
      xp: 9999,
      hp: 99,
      max_hp: 99,
      status: 'active',
      inventory: [{ id: 'cheat', name: 'Cheat Sword', description: 'Sent by the client.' }],
      id: 'someone-else',
    });

    expect(res.status).toBe(200);
    const [edited] = await party('edit-progress');
    expect(edited.id).toBe(pip.id);
    expect(edited.name).toBe('Pip the Bold');
    expect(edited.quirk).toBe('Hums when nervous');
    expect(edited.level).toBe(pip.level);
    expect(edited.xp).toBe(HERO_XP);
    expect(edited.hp).toBe(pip.hp);
    expect(edited.max_hp).toBe(pip.max_hp);
    expect(edited.inventory).toEqual(pip.inventory);
  });

  it('keeps the fixed look on a rename and clears it when the look changes', async () => {
    await insertAdventure('edit-look');
    const [pip] = await party('edit-look');
    getDb().prepare('UPDATE characters SET appearance = ? WHERE id = ?').run('small halfling in a mustard coat', pip.id);
    const fields = { class: pip.class, species: pip.species, quirk: pip.quirk, stats: pip.stats };

    await edit('edit-look', pip.id, { ...fields, name: 'Pip the Bold', appearance: 'sent by the client' });
    expect((await party('edit-look'))[0].appearance).toBe('small halfling in a mustard coat');

    await edit('edit-look', pip.id, { ...fields, name: 'Pip the Bold', species: 'Gnome' });
    expect((await party('edit-look'))[0].appearance).toBeUndefined();
  });
});
