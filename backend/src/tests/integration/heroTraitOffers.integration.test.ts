import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { getDb } from '../../persistence/database.js';
import { sessionRepository } from '../../repositories/sessionRepository.js';
import { ensureTraitOffers, type TraitAsker } from '../../services/heroTraitOfferService.js';
import { cleanupIntegrationEnvironment, insertSessionState, makeTestSession, setupIntegrationEnvironment, type IntegrationTestPaths } from './testSessionFixtures.js';

let paths: IntegrationTestPaths;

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

beforeAll(() => {
  paths = setupIntegrationEnvironment('trait-offers');
});

afterAll(() => {
  cleanupIntegrationEnvironment(paths);
});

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
