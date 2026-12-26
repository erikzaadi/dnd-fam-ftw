import type { AddressInfo } from 'net';
import type { Server } from 'http';
import express from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getDb } from '../../persistence/database.js';
import { createTurnRouter } from '../../routes/turnRoutes.js';
import { createSessionRouter } from '../../routes/sessionRoutes.js';
import { sessionRepository } from '../../repositories/sessionRepository.js';
import { createInitialArc, serializeArc } from '../../services/adventureLifecycleService.js';
import type { Character, EncounterState, SessionSnapshot } from '../../types.js';
import { pinTurnStrategy, scriptTurnOutput } from './mockNarrationProvider.js';
import { cleanupIntegrationEnvironment, insertSessionState, makeTestSession, setupIntegrationEnvironment, type IntegrationTestPaths } from './testSessionFixtures.js';

vi.mock('../../providers/ai/AiProviderFactory.js', async () => {
  const { createStagedMockNarrationProvider } = await import('./mockNarrationProvider.js');
  return {
    createNarrationProvider: vi.fn(() => createStagedMockNarrationProvider()),
    createChatClientForTier: vi.fn(() => {
      throw new Error('no provider in tests');
    }),
  };
});

let paths: IntegrationTestPaths;
let server: Server;
let baseUrl: string;

const setAdventure = (sessionId: string, format: 'one_evening' | 'long_lived') => {
  getDb().prepare('UPDATE sessions SET adventure_format = ?, adventure_status = ?, adventure_arc = ?, adventure_objective = ? WHERE id = ?')
    .run(format, 'active', serializeArc({ ...createInitialArc(), phase: 'development', playerActionCount: 2 }), 'Rescue the lost baker', sessionId);
};

const post = (path: string, body: Record<string, unknown>) => fetch(`${baseUrl}${path}`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

const snapshot = async (sessionId: string) => (await fetch(`${baseUrl}/session/${sessionId}/snapshot`)).json() as Promise<SessionSnapshot>;

const waitIdle = (sessionId: string) => vi.waitFor(async () => {
  expect((await snapshot(sessionId)).activeOperation).toBeNull();
});

const potion = (id: string) => ({ id, name: 'Healing Potion', description: 'Restores 3 HP', healValue: 3, consumable: true, transferable: true });

const activeEncounter = (): EncounterState => ({
  id: 'enc-goblins',
  name: 'Goblin Kitchen Brawl',
  status: 'active',
  round: 1,
  enemies: [{ id: 'enemy-cook', name: 'Goblin Cook', role: 'standard', hp: 6, maxHp: 6, status: 'active' }],
  areas: [],
});

// Hero ids are unique across adventures: each test adventure gets its own Pip and Zara.
const insertAdventure = async (id: string, format: 'one_evening' | 'long_lived', encounterState?: EncounterState) => {
  const [pip, zara] = makeTestSession().party;
  const party: Character[] = [
    { ...pip, id: `pip-${id}`, hp: 4, inventory: [potion(`potion-a-${id}`), potion(`potion-b-${id}`)] },
    { ...zara, id: `zara-${id}`, hp: 4, inventory: [potion(`potion-c-${id}`)] },
  ];
  await insertSessionState(makeTestSession({ id, party, activeCharacterId: `pip-${id}`, encounterState }));
  setAdventure(id, format);
};

const useItem = async (sessionId: string, requestId: string, characterId: string, itemId: string, targetCharacterId: string) => {
  const revision = (await snapshot(sessionId)).session.revision ?? 0;
  const res = await post(`/session/${sessionId}/action`, {
    action: 'use item',
    statUsed: 'none',
    actionType: 'use_item',
    itemId,
    characterId,
    targetCharacterId,
    requestId,
    expectedRevision: revision,
  });
  await waitIdle(sessionId);
  return res;
};

const xpOf = async (sessionId: string) => (await snapshot(sessionId)).session.party.map(hero => hero.xp ?? 0);

beforeAll(async () => {
  paths = setupIntegrationEnvironment('support-xp');
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    req.namespaceId = 'local';
    req.userEmail = null;
    next();
  });
  app.use(createSessionRouter());
  app.use(createTurnRouter());
  await new Promise<void>(resolve => {
    server = app.listen(0, () => resolve());
  });
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

beforeEach(() => {
  vi.restoreAllMocks();
  scriptTurnOutput();
});

afterAll(async () => {
  await new Promise<void>(resolve => server.close(() => resolve()));
  cleanupIntegrationEnvironment(paths);
});

describe('support XP for healing another hero', () => {
  pinTurnStrategy('parallel');

  it('pays the healer once per encounter, records it, and never pays a replay twice', async () => {
    const id = 'support-heal';
    await insertAdventure(id, 'long_lived', activeEncounter());

    expect((await useItem(id, 'heal-zara', `pip-${id}`, `potion-a-${id}`, `zara-${id}`)).status).toBe(202);
    let snap = await snapshot(id);
    expect(snap.session.party.map(hero => hero.hp)).toEqual([4, 7]);
    expect(snap.session.party.map(hero => hero.xp ?? 0)).toEqual([10, 0]);
    expect(snap.session.encounterState?.supportXpPaidHeroIds).toEqual([`pip-${id}`]);

    // A replayed request returns the committed turn and pays nothing more.
    await post(`/session/${id}/action`, { action: 'use item', statUsed: 'none', actionType: 'use_item', itemId: `potion-a-${id}`, characterId: `pip-${id}`, targetCharacterId: `zara-${id}`, requestId: 'heal-zara' });
    await waitIdle(id);
    expect(await xpOf(id)).toEqual([10, 0]);

    // Healing yourself never counts.
    await useItem(id, 'zara-self', `zara-${id}`, `potion-c-${id}`, `zara-${id}`);
    expect(await xpOf(id)).toEqual([10, 0]);

    // A second heal by the same hero in the same encounter is capped.
    snap = await snapshot(id);
    expect(snap.session.activeCharacterId).toBe(`pip-${id}`);
    await useItem(id, 'heal-zara-again', `pip-${id}`, `potion-b-${id}`, `zara-${id}`);
    snap = await snapshot(id);
    expect(snap.session.party.map(hero => hero.xp ?? 0)).toEqual([10, 0]);
    expect(snap.session.encounterState?.supportXpPaidHeroIds).toEqual([`pip-${id}`]);
  });

  it('stores the level-up on the turn when the award crosses a level (#563)', async () => {
    const id = 'support-level-up';
    await insertAdventure(id, 'long_lived', activeEncounter());
    getDb().prepare('UPDATE characters SET xp = 45, level = 1 WHERE id = ?').run(`pip-${id}`);
    await useItem(id, 'heal-level-up', `pip-${id}`, `potion-a-${id}`, `zara-${id}`);
    const snap = await snapshot(id);
    expect(snap.session.party[0]).toMatchObject({ xp: 55, level: 2, max_hp: 12 });
    expect(snap.history.at(-1)?.levelChanges).toEqual([{ characterId: `pip-${id}`, characterName: 'Pip', newLevel: 2, maxHpGain: 2 }]);
  });

  it('pays nothing outside an encounter', async () => {
    const id = 'support-no-encounter';
    await insertAdventure(id, 'long_lived');
    await useItem(id, 'heal-at-rest', `pip-${id}`, `potion-a-${id}`, `zara-${id}`);
    const snap = await snapshot(id);
    expect(snap.session.party.map(hero => hero.hp)).toEqual([4, 7]);
    expect(snap.session.party.map(hero => hero.xp ?? 0)).toEqual([0, 0]);
  });

  it('pays nothing in a one-evening adventure', async () => {
    const id = 'support-one-evening';
    await insertAdventure(id, 'one_evening', activeEncounter());
    await useItem(id, 'heal-evening', `pip-${id}`, `potion-a-${id}`, `zara-${id}`);
    const snap = await snapshot(id);
    expect(snap.session.party.map(hero => hero.hp)).toEqual([4, 7]);
    expect(snap.session.party.map(hero => hero.xp ?? 0)).toEqual([0, 0]);
    expect(snap.history.at(-1)?.levelChanges).toBeUndefined();
  });
});

describe('support XP for crafting or improving an item a teammate uses', () => {
  pinTurnStrategy('parallel');

  const insertWithCharm = async (id: string, encounterState?: EncounterState) => {
    await insertAdventure(id, 'long_lived', encounterState);
    const state = (await sessionRepository.getSession(id))!;
    state.party[1].inventory.push({ id: `charm-${id}`, name: 'Lucky Charm', description: 'Hums', statBonuses: { magic: 2 }, makerCharacterId: `pip-${id}` });
    state.activeCharacterId = `zara-${id}`;
    await sessionRepository.updateSession(id, state);
  };
  const useCharm = (id: string, requestId: string) => useItem(id, requestId, `zara-${id}`, `charm-${id}`, `zara-${id}`);
  const makerOf = async (id: string) => (await sessionRepository.getSession(id))!.party[1].inventory.find(item => item.id === `charm-${id}`)?.makerCharacterId;

  it('pays the improver on the first use in a fight, and settles the item', async () => {
    const id = 'support-charm';
    await insertWithCharm(id, activeEncounter());
    await useCharm(id, 'charm-1');
    expect(await xpOf(id)).toEqual([10, 0]);
    expect(await makerOf(id)).toBeUndefined();
    expect((await snapshot(id)).session.encounterState?.supportXpPaidHeroIds).toEqual([`pip-${id}`]);
  });

  it('pays nothing outside a fight, and keeps the item unsettled', async () => {
    const id = 'support-charm-rest';
    await insertWithCharm(id);
    await useCharm(id, 'charm-rest');
    expect(await xpOf(id)).toEqual([0, 0]);
    expect(await makerOf(id)).toBe(`pip-${id}`);
  });

  it('pays the crafter of a consumable another hero uses up, and not for using it themselves', async () => {
    const id = 'support-crafted';
    await insertAdventure(id, 'long_lived', activeEncounter());
    const state = (await sessionRepository.getSession(id))!;
    state.party[0].inventory[0].makerCharacterId = `pip-${id}`;
    state.party[1].inventory[0].makerCharacterId = `pip-${id}`;
    await sessionRepository.updateSession(id, state);

    await useItem(id, 'own-potion', `pip-${id}`, `potion-a-${id}`, `pip-${id}`);
    expect(await xpOf(id)).toEqual([0, 0]);
    await useItem(id, 'crafted-potion', `zara-${id}`, `potion-c-${id}`, `zara-${id}`);
    expect(await xpOf(id)).toEqual([10, 0]);
  });
});
