import type { AddressInfo } from 'net';
import type { Server } from 'http';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createCharacterRouter } from '../../routes/characterRoutes.js';
import { getDb } from '../../persistence/database.js';
import { sessionRepository } from '../../repositories/sessionRepository.js';
import { ensureTraitOffers, needsTraitOfferRun, type TraitAsker } from '../../services/heroTraitOfferService.js';
import { operationRepository } from '../../repositories/operationRepository.js';
import { acceptSessionOperation } from '../../services/sessionOperationService.js';
import { cleanupIntegrationEnvironment, insertSessionState, makeTestSession, setupIntegrationEnvironment, type IntegrationTestPaths } from './testSessionFixtures.js';

let paths: IntegrationTestPaths;
let server: Server;
let baseUrl: string;

const threeTraits = { traits: [
  { name: 'Snack Sense', description: 'Finds food anywhere.' },
  { name: 'Shared Picnic', description: 'Feeds the whole party.', support: true },
  { name: 'Light Step', description: 'Hard to hear coming.' },
] };

const setFormat = (id: string, format: 'long_lived' | 'one_evening') => {
  getDb().prepare('UPDATE sessions SET adventure_format = ? WHERE id = ?').run(format, id);
};

const setLevel = (characterId: string, level: number) => {
  getDb().prepare('UPDATE characters SET level = ? WHERE id = ?').run(level, characterId);
};

// Hero ids are unique across adventures: each test adventure gets its own Pip and Zara.
const insertAdventure = async (id: string, format: 'long_lived' | 'one_evening') => {
  const base = makeTestSession();
  await insertSessionState(makeTestSession({ id, party: base.party.map(hero => ({ ...hero, id: `${hero.id}-${id}` })), activeCharacterId: `char-pip-${id}` }));
  setFormat(id, format);
};

const party = async (id: string) => (await sessionRepository.getSession(id))!.party;

beforeAll(async () => {
  paths = setupIntegrationEnvironment('trait-offers');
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

const pick = (sessionId: string, characterId: string, traitName: string) => fetch(`${baseUrl}/session/${sessionId}/character/${characterId}/trait`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ traitName }),
});

const offerTo = (characterId: string) => {
  getDb().prepare('UPDATE characters SET trait_offer = ? WHERE id = ?').run(JSON.stringify({
    level: 6,
    options: threeTraits.traits.map(trait => ({ ...trait, level: 6 })),
  }), characterId);
};

describe('trait offers', () => {
  it('makes one offer for a hero who reached level 3, and keeps it on later runs', async () => {
    await insertAdventure('offer-long', 'long_lived');
    setLevel('char-pip-offer-long', 3);
    const ask = vi.fn<TraitAsker>().mockResolvedValue(threeTraits);

    await ensureTraitOffers('offer-long', ask);
    const [pip, zara] = await party('offer-long');
    expect(pip.traitOffer?.level).toBe(3);
    expect(pip.traitOffer?.options.map(option => option.name)).toEqual(['Snack Sense', 'Shared Picnic', 'Light Step']);
    expect(zara.traitOffer).toBeUndefined();

    ask.mockResolvedValue({ traits: [{ name: 'Different', description: 'A re-roll.', support: true }, { name: 'X', description: 'x' }, { name: 'Y', description: 'y' }] });
    await ensureTraitOffers('offer-long', ask);
    expect(ask).toHaveBeenCalledTimes(1);
    expect((await party('offer-long'))[0].traitOffer).toEqual(pip.traitOffer);
  });

  it('passes the DM Prep trait themes to the offer and keeps the support rule', async () => {
    await insertAdventure('offer-themes', 'long_lived');
    setLevel('char-pip-offer-themes', 3);
    getDb().prepare('UPDATE sessions SET dm_prep = ? WHERE id = ?')
      .run('PREMISE: Save the grove.\nTRAIT THEMES: The Bell Order teaches sound magic.\nDM NOTE: Be kind.', 'offer-themes');
    const ask = vi.fn<TraitAsker>().mockResolvedValue({ traits: [{ name: 'Bell Tone', description: 'Rings true.' }, { name: 'Echo Step', description: 'Hops.' }, { name: 'Hum', description: 'Hums.' }] });

    await ensureTraitOffers('offer-themes', ask);
    expect(ask.mock.calls.every(([context]) => context.traitThemes === 'The Bell Order teaches sound magic.')).toBe(true);
    const [pip] = await party('offer-themes');
    expect(pip.traitOffer?.options.some(option => option.support)).toBe(true);
  });

  it('makes no offer below level 3, once a level is claimed, or in one-evening adventures', async () => {
    await insertAdventure('offer-claimed', 'long_lived');
    setLevel('char-pip-offer-claimed', 5);
    getDb().prepare("UPDATE characters SET traits = ? WHERE id = 'char-pip-offer-claimed'")
      .run(JSON.stringify([{ name: 'Snack Sense', description: 'Finds food.', level: 3 }]));
    await insertAdventure('offer-evening', 'one_evening');
    setLevel('char-pip-offer-evening', 4);
    const ask = vi.fn<TraitAsker>().mockResolvedValue(threeTraits);

    await ensureTraitOffers('offer-claimed', ask);
    await ensureTraitOffers('offer-evening', ask);

    expect(ask).not.toHaveBeenCalled();
    expect((await party('offer-claimed')).map(hero => hero.traitOffer)).toEqual([undefined, undefined]);
  });

  it('keeps a stored offer when a turn computed before it commits', async () => {
    await insertAdventure('offer-race', 'long_lived');
    setLevel('char-zara-offer-race', 6);
    const before = (await sessionRepository.getSession('offer-race'))!;

    await ensureTraitOffers('offer-race', vi.fn<TraitAsker>().mockResolvedValue(threeTraits));
    sessionRepository.writeGameplayStateSync('offer-race', { ...before, turn: before.turn + 1 });

    expect((await party('offer-race'))[1].traitOffer?.level).toBe(3);
  });
});

describe('the signature trait at level 10', () => {
  const claimed = [3, 6, 9].map(level => ({ name: `Trait ${level}`, description: 'Earned.', level }));
  const signature = { traits: [{ name: 'Endless Picnic', description: 'Feeds a whole town.', support: true }] };

  const insertLevelTen = async (id: string) => {
    await insertAdventure(id, 'long_lived');
    setLevel(`char-pip-${id}`, 10);
    getDb().prepare('UPDATE characters SET traits = ? WHERE id = ?').run(JSON.stringify(claimed), `char-pip-${id}`);
  };

  it('is granted with no offer, once', async () => {
    await insertLevelTen('sig-grant');
    const revision = sessionRepository.getRevision('sig-grant')!;
    const ask = vi.fn<TraitAsker>().mockResolvedValue(signature);

    await ensureTraitOffers('sig-grant', ask);
    await ensureTraitOffers('sig-grant', ask);

    const [pip] = await party('sig-grant');
    expect(ask).toHaveBeenCalledTimes(1);
    expect(pip.traits?.map(trait => trait.name)).toEqual(['Trait 3', 'Trait 6', 'Trait 9', 'Endless Picnic']);
    expect(pip.traits?.[3]).toMatchObject({ level: 10, support: true });
    expect(pip.traitOffer).toBeUndefined();
    expect(sessionRepository.getRevision('sig-grant')).toBe(revision + 1);
  });

  it('is not granted again when the hero got one while it was being made', async () => {
    await insertLevelTen('sig-twice');
    const ask = vi.fn<TraitAsker>().mockImplementation(async () => {
      getDb().prepare('UPDATE characters SET traits = ? WHERE id = ?')
        .run(JSON.stringify([...claimed, { name: 'First', description: 'Got here first.', level: 10 }]), 'char-pip-sig-twice');
      return signature;
    });

    await ensureTraitOffers('sig-twice', ask);

    expect((await party('sig-twice'))[0].traits?.map(trait => trait.name)).toEqual(['Trait 3', 'Trait 6', 'Trait 9', 'First']);
  });

  it('waits for the next run while an action is resolving', async () => {
    await insertLevelTen('sig-busy');
    const accepted = acceptSessionOperation({ sessionId: 'sig-busy', namespaceId: 'local', kind: 'action', payload: {} });
    expect(accepted.type).toBe('accepted');
    const ask = vi.fn<TraitAsker>().mockResolvedValue(signature);

    await ensureTraitOffers('sig-busy', ask);
    const [busy] = await party('sig-busy');
    expect(busy.traits).toHaveLength(3);
    expect(busy.traitOffer).toBeUndefined();

    operationRepository.failInterrupted();
    await ensureTraitOffers('sig-busy', ask);
    expect((await party('sig-busy'))[0].traits?.[3].name).toBe('Endless Picnic');
  });

  it('grants an offer still pending from before, without asking the AI', async () => {
    await insertLevelTen('sig-old');
    getDb().prepare('UPDATE characters SET trait_offer = ? WHERE id = ?')
      .run(JSON.stringify({ level: 10, options: [{ name: 'Old Legend', description: 'Waited a while.', level: 10 }] }), 'char-pip-sig-old');
    const ask = vi.fn<TraitAsker>();
    expect((await party('sig-old')).map(needsTraitOfferRun)).toEqual([true, false]);

    await ensureTraitOffers('sig-old', ask);

    const [pip] = await party('sig-old');
    expect(ask).not.toHaveBeenCalled();
    expect(pip.traits?.[3]).toMatchObject({ name: 'Old Legend', level: 10 });
    expect(pip.traitOffer).toBeUndefined();
    expect(needsTraitOfferRun(pip)).toBe(false);
  });
});

describe('picking a trait', () => {
  it('saves the picked trait with the offer level and clears the offer', async () => {
    await insertAdventure('pick-ok', 'long_lived');
    getDb().prepare('UPDATE characters SET traits = ? WHERE id = ?')
      .run(JSON.stringify([{ name: 'Keen Nose', description: 'Smells trouble.', level: 3 }]), 'char-pip-pick-ok');
    offerTo('char-pip-pick-ok');
    const revision = sessionRepository.getRevision('pick-ok')!;

    const res = await pick('pick-ok', 'char-pip-pick-ok', 'Shared Picnic');

    expect(res.status).toBe(200);
    const [pip] = await party('pick-ok');
    expect(pip.traits).toEqual([
      { name: 'Keen Nose', description: 'Smells trouble.', level: 3 },
      { name: 'Shared Picnic', description: 'Feeds the whole party.', support: true, level: 6 },
    ]);
    expect(pip.traitOffer).toBeUndefined();
    expect(sessionRepository.getRevision('pick-ok')).toBe(revision + 1);
  });

  it('rejects a trait that was not offered, a hero with no offer, and a one-evening adventure', async () => {
    await insertAdventure('pick-bad', 'long_lived');
    offerTo('char-pip-pick-bad');
    await insertAdventure('pick-evening', 'one_evening');
    offerTo('char-pip-pick-evening');

    const notOffered = await pick('pick-bad', 'char-pip-pick-bad', 'Dragon Form');
    expect(notOffered.status).toBe(409);
    expect(await notOffered.json()).toMatchObject({ error: 'trait_not_offered' });
    expect((await pick('pick-bad', 'char-zara-pick-bad', 'Shared Picnic')).status).toBe(409);
    expect((await pick('pick-bad', 'char-nobody', 'Shared Picnic')).status).toBe(404);
    expect((await pick('pick-evening', 'char-pip-pick-evening', 'Shared Picnic')).status).toBe(409);

    const [pip] = await party('pick-bad');
    expect(pip.traits).toBeUndefined();
    expect(pip.traitOffer?.options).toHaveLength(3);
  });

  it('ignores traits sent with a hero edit', async () => {
    await insertAdventure('pick-edit', 'long_lived');
    offerTo('char-pip-pick-edit');
    const [pip] = await party('pick-edit');

    const res = await fetch(`${baseUrl}/character/${pip.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId: 'pick-edit',
        characterData: { name: pip.name, class: pip.class, species: pip.species, quirk: pip.quirk, stats: pip.stats, traits: [{ name: 'Cheat', description: 'Sent by the client.' }], traitOffer: null },
      }),
    });

    expect(res.status).toBe(200);
    const [edited] = await party('pick-edit');
    expect(edited.traits).toBeUndefined();
    expect(edited.traitOffer?.level).toBe(6);
  });
});
