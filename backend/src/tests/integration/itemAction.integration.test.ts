import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { sessionRepository } from '../../repositories/sessionRepository.js';
import { executeTurnAction } from '../../services/turnService.js';
import { FIXED_NARRATION_OUTPUT, TURN_STRATEGIES, expectTurnStrategy, mockGenerateTurn, mockNarrateResolved, mockProposeMechanics, narratingMock, narrationInputFor, scriptTurnOutput } from './mockNarrationProvider.js';
import { cleanupIntegrationEnvironment, insertSessionState, makeTestSession, setupIntegrationEnvironment, type IntegrationTestPaths } from './testSessionFixtures.js';
import { namespaceRepository } from '../../repositories/namespaceRepository.js';

vi.mock('../../providers/ai/AiProviderFactory.js', async () => {
  const { createStagedMockNarrationProvider } = await import('./mockNarrationProvider.js');
  return {
    createNarrationProvider: vi.fn(() => createStagedMockNarrationProvider()),
    createChatClientForTier: vi.fn(),
  };
});

let paths: IntegrationTestPaths;

beforeAll(() => {
  paths = setupIntegrationEnvironment('item-action');
});

beforeEach(() => {
  scriptTurnOutput();
});

afterEach(() => {
  delete process.env.AI_TURN_STRATEGY;
});

afterAll(() => {
  cleanupIntegrationEnvironment(paths);
});

// Item effects are applied by the engine before any AI call, under either strategy.
// The healing item must heal exactly once: resolved_first once added a second heal
// from the attempt text through the free-action healing policy.
describe.each(TURN_STRATEGIES)('executeTurnAction item action integration (%s)', (strategy) => {
  beforeEach(() => {
    process.env.AI_TURN_STRATEGY = strategy;
  });

  it('uses a consumable healing item, persists HP/inventory changes, and reports change metadata', async () => {
    const pip = {
      ...makeTestSession().party[0],
      hp: 4,
      inventory: [{
        id: 'potion-1',
        name: 'Healing Potion',
        description: 'Restores 3 HP',
        healValue: 3,
        consumable: true,
        transferable: true,
      }],
    };
    await insertSessionState(makeTestSession({
      id: `item-action-session-${strategy}`,
      party: [pip],
      activeCharacterId: 'char-pip',
    }));

    const result = await executeTurnAction(`item-action-session-${strategy}`, 'local', {
      action: 'use item',
      statUsed: 'none',
      actionType: 'use_item',
      itemId: 'potion-1',
      characterId: 'char-pip',
      targetCharacterId: 'char-pip',
    });

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }

    expectTurnStrategy(result, strategy);
    expect(narratingMock(strategy)).toHaveBeenCalledTimes(1);
    expect(narrationInputFor(strategy)?.actionAttempt).toContain('Pip used Healing Potion');
    expect(narrationInputFor(strategy)?.inventory).toEqual([]);
    if (strategy === 'resolved_first') {
      expect(narrationInputFor(strategy)?.resolvedTurn?.facts.join(' ')).toContain('Pip regained 3 HP');
    }

    const stored = await sessionRepository.getSession(`item-action-session-${strategy}`);
    expect(stored?.party[0].hp).toBe(7);
    expect(stored?.party[0].inventory).toHaveLength(0);

    expect(result.body.turnResult.lastAction?.actionAttempt).toContain('Pip used Healing Potion');
    expect(result.body.turnResult.hpChanges).toEqual([
      { characterId: 'char-pip', characterName: 'Pip', change: 3, newHp: 7, maxHp: 10 },
    ]);
    expect(result.body.turnResult.inventoryChanges).toEqual([
      { characterName: 'Pip', itemName: 'Healing Potion', type: 'removed' },
    ]);
  });

  it('logs choicesEscalated beside choicesFailed through production console.log', async () => {
    scriptTurnOutput({ ...FIXED_NARRATION_OUTPUT, choicesFailed: false, choicesEscalated: true } as typeof FIXED_NARRATION_OUTPUT);
    const log = vi.spyOn(console, 'log');
    await insertSessionState(makeTestSession({
      id: `item-action-metrics-session-${strategy}`,
      party: [{
        ...makeTestSession().party[0],
        hp: 4,
        inventory: [{ id: 'potion-2', name: 'Healing Potion', description: 'Restores 3 HP', healValue: 3, consumable: true, transferable: true }],
      }],
      activeCharacterId: 'char-pip',
    }));

    const result = await executeTurnAction(`item-action-metrics-session-${strategy}`, 'local', {
      action: 'use item',
      statUsed: 'none',
      actionType: 'use_item',
      itemId: 'potion-2',
      characterId: 'char-pip',
      targetCharacterId: 'char-pip',
    });

    expectTurnStrategy(result, strategy);
    const line = log.mock.calls.map(call => String(call[0])).find(message => message.includes(`[Metrics] turn_complete session=item-action-metrics-session-${strategy}`));
    expect(line).toContain('choicesFailed=false choicesEscalated=true');
    log.mockRestore();
  });
});

describe('executeTurnAction item action limits', () => {
  it('applies the namespace turn limit to item turns like any other turn', async () => {
    await insertSessionState(makeTestSession({
      id: 'item-action-limit-session',
      turn: 3,
      party: [{
        ...makeTestSession().party[0],
        inventory: [{ id: 'potion-3', name: 'Healing Potion', description: 'Restores 3 HP', healValue: 3, consumable: true, transferable: true }],
      }],
      activeCharacterId: 'char-pip',
    }));
    namespaceRepository.setNamespaceLimits('local', null, 2);
    try {
      const result = await executeTurnAction('item-action-limit-session', 'local', {
        action: 'use item',
        statUsed: 'none',
        actionType: 'use_item',
        itemId: 'potion-3',
        characterId: 'char-pip',
      });
      expect(result).toMatchObject({ ok: false, status: 403, body: { error: 'turn_limit' } });
      expect(mockGenerateTurn).not.toHaveBeenCalled();
      expect(mockProposeMechanics).not.toHaveBeenCalled();
      expect(mockNarrateResolved).not.toHaveBeenCalled();
      expect((await sessionRepository.getSession('item-action-limit-session'))?.party[0].inventory).toHaveLength(1);
    } finally {
      namespaceRepository.setNamespaceLimits('local', null, null);
    }
  });
});

describe('giving an item on your turn only', () => {
  const rope = { id: 'rope', name: 'Rope', description: 'Ten metres', transferable: true };
  const give = (sessionId: string) => executeTurnAction(sessionId, 'local', {
    action: 'give item', statUsed: 'none', actionType: 'give_item', itemId: 'rope', characterId: 'char-pip', targetCharacterId: 'char-zara',
  });
  const seed = async (id: string, activeCharacterId: string) => {
    const [pip] = makeTestSession().party;
    await insertSessionState(makeTestSession({
      id,
      party: [{ ...pip, inventory: [rope] }, { ...pip, id: 'char-zara', name: 'Zara', inventory: [] }],
      activeCharacterId,
    }));
  };

  it('moves the item and passes the turn on for the hero who is up', async () => {
    await seed('give-on-turn', 'char-pip');
    expect((await give('give-on-turn')).ok).toBe(true);
    const stored = await sessionRepository.getSession('give-on-turn');
    expect(stored?.party.map(hero => hero.inventory.map(item => item.name))).toEqual([[], ['Rope']]);
    expect(stored?.activeCharacterId).toBe('char-zara');
  });

  it('refuses a hero who is not up and changes nothing', async () => {
    await seed('give-off-turn', 'char-zara');
    expect(await give('give-off-turn')).toMatchObject({ ok: false, status: 409, body: { error: 'not_your_turn' } });
    const stored = await sessionRepository.getSession('give-off-turn');
    expect(stored?.party[0].inventory).toHaveLength(1);
    expect(stored?.activeCharacterId).toBe('char-zara');
  });
});
