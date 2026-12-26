import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTraitOfferLevel } from '@dnd-fam-ftw/shared';
import { getDb } from '../../persistence/database.js';
import { sessionRepository } from '../../repositories/sessionRepository.js';
import { GameEngine } from '../../services/gameEngine.js';
import { executeTurnAction } from '../../services/turnService.js';
import { SESSION_ID, seed } from '../../scripts/seedLevelUp.js';
import { scriptTurnOutput } from './mockNarrationProvider.js';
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

vi.mock('../../realtime/sessionEvents.js', () => ({
  broadcastUpdate: vi.fn(),
  broadcastSessionChanged: vi.fn(),
}));

let paths: IntegrationTestPaths;

beforeAll(() => {
  paths = setupIntegrationEnvironment('level-up-seed');
  // Trait offers and summaries are answered locally (as under dev:mock), so the
  // built-in traits are offered at once and nothing reaches the network.
  process.env.TEST_AI_MOCK = 'true';
});

afterAll(() => {
  delete process.env.TEST_AI_MOCK;
  cleanupIntegrationEnvironment(paths);
});

const load = async () => (await sessionRepository.getSession(SESSION_ID))!;

const finalBlow = () => executeTurnAction(SESSION_ID, 'local', {
  action: 'Land the final blow on Rustbucket',
  statUsed: 'might',
  difficulty: 'normal',
  difficultyValue: 10,
});

describe('level-up seed', () => {
  beforeEach(() => {
    seed(getDb());
    scriptTurnOutput();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('seeds a long-lived adventure with four heroes 20 XP short of a trait level, one hit from a win', async () => {
    const session = await load();
    expect(session.adventure?.format).toBe('long_lived');
    expect(session.party.map(hero => [hero.level, hero.xp, hero.max_hp, hero.hp])).toEqual([
      [2, 330, 12, 12],
      [5, 1530, 18, 18],
      [8, 3630, 24, 24],
      [9, 4530, 26, 26],
    ]);
    expect(session.party.map(hero => (hero.traits ?? []).map(trait => trait.level))).toEqual([[], [3], [3, 6], [3, 6, 9]]);
    expect(session.party.map(hero => nextTraitOfferLevel(hero))).toEqual([null, null, null, null]);
    const active = session.encounterState?.enemies.filter(enemy => enemy.status === 'active');
    expect(session.encounterState?.status).toBe('active');
    expect(active?.map(enemy => [enemy.name, enemy.hp])).toEqual([['Rustbucket the Practice Golem', 1]]);
  });

  it('leaves one copy when seeded again, and removes the adventure under its first id', async () => {
    await insertSessionState(makeTestSession({ id: 'seed-level-up' }));
    seed(getDb());
    expect(getDb().prepare('SELECT COUNT(*) AS n FROM sessions WHERE id = ?').get('seed-level-up')).toMatchObject({ n: 0 });
    expect(getDb().prepare('SELECT COUNT(*) AS n FROM sessions WHERE id = ?').get(SESSION_ID)).toMatchObject({ n: 1 });
    expect(getDb().prepare('SELECT COUNT(*) AS n FROM characters WHERE sessionId = ?').get(SESSION_ID)).toMatchObject({ n: 4 });
  });

  it('levels all four heroes to 3, 6, 9 and 10 with one successful attack, three offered a new trait and the last granted theirs', async () => {
    vi.spyOn(GameEngine, 'rollDice').mockReturnValue({ roll: 18, total: 22 });
    // The trait AI request is refused locally; the built-in traits are used instead.
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const result = await finalBlow();
    expect(result.ok).toBe(true);
    // The turn submission queues these after the commit; here the test does.
    if (result.ok) {
      result.queueSideEffects?.();
    }

    const session = await load();
    expect(session.encounterState?.status).toBe('defeated');
    expect(session.party.map(hero => [hero.level, hero.xp, hero.max_hp])).toEqual([
      [3, 355, 14],
      [6, 1555, 20],
      [9, 3655, 26],
      [10, 4555, 28],
    ]);
    await vi.waitFor(async () => {
      const { party } = await load();
      expect(party.map(hero => hero.traitOffer?.level)).toEqual([3, 6, 9, undefined]);
      expect(party[3].traits?.map(trait => trait.level)).toEqual([3, 6, 9, 10]);
    }, { timeout: 3000 });
  });

  it('keeps the fight going and levels nobody on a miss', async () => {
    vi.spyOn(GameEngine, 'rollDice').mockReturnValue({ roll: 3, total: 4 });
    const result = await finalBlow();
    expect(result.ok).toBe(true);

    const session = await load();
    expect(session.encounterState?.status).toBe('active');
    expect(session.party.map(hero => hero.level)).toEqual([2, 5, 8, 9]);
  });
});
