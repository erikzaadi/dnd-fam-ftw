import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getDb } from '../../persistence/database.js';
import { sessionRepository } from '../../repositories/sessionRepository.js';
import { turnHistoryRepository } from '../../repositories/turnHistoryRepository.js';
import { createInitialArc, serializeArc } from '../../services/adventureLifecycleService.js';
import { executeTurnAction } from '../../services/turnService.js';
import type { EncounterState, InventoryItem } from '../../types.js';
import { TURN_STRATEGIES, scriptTurnOutput } from './mockNarrationProvider.js';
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

beforeAll(() => {
  paths = setupIntegrationEnvironment('support-xp-farming');
});

afterAll(() => {
  cleanupIntegrationEnvironment(paths);
});

// Enough HP that no test turn wins the fight, which would pay the whole party.
const fight = (): EncounterState => ({
  id: 'enc-goblins',
  name: 'Goblin Kitchen Brawl',
  status: 'active',
  round: 1,
  enemies: [{ id: 'enemy-cook', name: 'Goblin Cook', role: 'boss', hp: 200, maxHp: 200, status: 'active' }],
  areas: [],
});

// Not consumable, so the same heal can be repeated.
const salve: InventoryItem = { id: 'salve', name: 'Salve', description: 'Restores 1 HP', healValue: 1, consumable: false };

// Tries to farm support XP through whole turns in a long-lived adventure (#67).
describe.each(TURN_STRATEGIES)('support XP cannot be farmed (%s)', strategy => {
  beforeEach(() => {
    process.env.AI_TURN_STRATEGY = strategy;
    scriptTurnOutput();
    // Every d20 lands on 15, so each rolled action succeeds.
    vi.spyOn(Math, 'random').mockReturnValue(0.7);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete process.env.AI_TURN_STRATEGY;
  });

  const start = async (name: string, options: { zaraHp: number; encounterState?: EncounterState }) => {
    const id = `${name}-${strategy}`;
    const [pip, zara] = makeTestSession().party;
    const party = [
      { ...pip, id: `pip-${id}`, hp: pip.max_hp, inventory: [salve] },
      { ...zara, id: `zara-${id}`, hp: options.zaraHp },
    ];
    await insertSessionState(makeTestSession({ id, party, activeCharacterId: `pip-${id}`, encounterState: options.encounterState }));
    getDb().prepare("UPDATE sessions SET adventure_format = 'long_lived', adventure_status = 'active', adventure_arc = ? WHERE id = ?")
      .run(serializeArc({ ...createInitialArc(), phase: 'development' }), id);

    const load = async () => (await sessionRepository.getSession(id))!;
    const act = async (request: Parameters<typeof executeTurnAction>[2]) => {
      const result = await executeTurnAction(id, 'local', request);
      expect(result.ok).toBe(true);
    };
    return {
      load,
      xp: async () => (await load()).party.map(hero => hero.xp ?? 0),
      hp: async () => (await load()).party.map(hero => hero.hp),
      zaraBuffs: async () => (await load()).party[1].buffs ?? [],
      healZara: () => act({ action: 'use item', statUsed: 'none', actionType: 'use_item', itemId: 'salve', characterId: `pip-${id}`, targetCharacterId: `zara-${id}` }),
      blessZara: () => act({ action: 'Bless Zara', statUsed: 'magic', difficulty: 'easy', actionIntent: 'bless_character', targetCharacterId: `zara-${id}` }),
      // Zara's own roll of the blessed stat: this is what uses the boon.
      zaraRolls: () => act({ action: 'Study the strange runes', statUsed: 'magic', difficulty: 'easy' }),
      comboWithZara: async () => {
        await turnHistoryRepository.addTurnResult(id, {
          narration: 'The cook raises a ladle.',
          choices: [{ label: 'Strike together', difficulty: 'easy', stat: 'might', difficultyValue: 8, flavor: 'combo', helperCharacterName: 'Zara' }],
          imagePrompt: null,
          imageSuggested: false,
        }, null);
        const [choice] = (await load()).lastChoices;
        await act({ action: choice.label, statUsed: choice.stat, choiceId: choice.id });
      },
      startFight: async () => sessionRepository.updateSession(id, { ...await load(), encounterState: fight() }),
    };
  };

  it('pays nothing for healing a hero at full health, over and over, in a fight', async () => {
    const game = await start('full-health', { zaraHp: 10, encounterState: fight() });
    for (let round = 0; round < 3; round++) {
      await game.healZara();
      await game.zaraRolls();
    }
    expect(await game.xp()).toEqual([0, 0]);
  });

  it('pays nothing for healing and blessing between fights, over and over', async () => {
    const game = await start('at-rest', { zaraHp: 4 });
    for (let round = 0; round < 3; round++) {
      await game.healZara();
      await game.zaraRolls();
      await game.blessZara();
      expect(await game.zaraBuffs()).toHaveLength(1);
      await game.zaraRolls();
    }
    // The heals were real, so only the missing fight kept them from paying.
    expect(await game.hp()).toEqual([10, 7]);
    expect((await game.load()).encounterState).toBeUndefined();
    expect(await game.xp()).toEqual([0, 0]);
  });

  it('pays nothing for a blessing given between fights and used in the next one', async () => {
    const game = await start('saved-blessing', { zaraHp: 10 });
    await game.blessZara();
    expect(await game.zaraBuffs()).toHaveLength(1);
    await game.startFight();
    await game.zaraRolls();
    expect(await game.xp()).toEqual([0, 0]);
  });

  it('pays one real heal in a fight once, and no second heal or used blessing after it', async () => {
    const game = await start('one-heal', { zaraHp: 4, encounterState: fight() });
    await game.healZara();
    expect(await game.xp()).toEqual([10, 0]);
    await game.zaraRolls();
    await game.healZara();
    expect(await game.hp()).toEqual([10, 6]);
    await game.zaraRolls();
    await game.blessZara();
    await game.zaraRolls();
    expect(await game.xp()).toEqual([10, 0]);
  });

  it('pays one blessing used in a fight once, and no second one', async () => {
    const game = await start('one-blessing', { zaraHp: 10, encounterState: fight() });
    await game.blessZara();
    expect(await game.xp()).toEqual([0, 0]);
    await game.zaraRolls();
    expect(await game.xp()).toEqual([10, 0]);
    await game.blessZara();
    await game.zaraRolls();
    expect(await game.xp()).toEqual([10, 0]);
  });

  it('pays the helper of a suggested combo, but not an ally a typed action only names', async () => {
    const combo = await start('combo', { zaraHp: 10, encounterState: fight() });
    await combo.comboWithZara();
    expect(await combo.xp()).toEqual([0, 10]);

    const named = await start('named', { zaraHp: 10, encounterState: fight() });
    await named.blessZara();
    expect(await named.xp()).toEqual([0, 0]);
  });
});
