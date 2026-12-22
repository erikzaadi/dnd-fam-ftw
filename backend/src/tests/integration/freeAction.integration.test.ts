import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { GameEngine } from '../../services/gameEngine.js';
import { sessionRepository } from '../../repositories/sessionRepository.js';
import { executeTurnAction } from '../../services/turnService.js';
import { FIXED_NARRATION_OUTPUT, TURN_STRATEGIES, expectTurnStrategy, narratingMock, narrationInputFor, pinTurnStrategy, scriptTurnOutput } from './mockNarrationProvider.js';
import { cleanupIntegrationEnvironment, insertSessionState, makeTestSession, setupIntegrationEnvironment, type IntegrationTestPaths } from './testSessionFixtures.js';
import { storeActionPreview } from '../../services/actionPreviewStore.js';
import { turnHistoryRepository } from '../../repositories/turnHistoryRepository.js';

const realtimeMocks = vi.hoisted(() => ({
  broadcastUpdate: vi.fn(),
  broadcastSessionChanged: vi.fn(),
}));

vi.mock('../../providers/ai/AiProviderFactory.js', async () => {
  const { createStagedMockNarrationProvider } = await import('./mockNarrationProvider.js');
  return {
    createNarrationProvider: vi.fn(() => createStagedMockNarrationProvider()),
    createChatClientForTier: vi.fn(),
  };
});

vi.mock('../../realtime/sessionEvents.js', () => ({
  broadcastUpdate: realtimeMocks.broadcastUpdate,
  broadcastSessionChanged: realtimeMocks.broadcastSessionChanged,
}));

let paths: IntegrationTestPaths;

beforeAll(() => {
  paths = setupIntegrationEnvironment('free-action');
});

beforeEach(() => {
  scriptTurnOutput();
  realtimeMocks.broadcastUpdate.mockReset();
  realtimeMocks.broadcastSessionChanged.mockReset();
});

afterEach(() => {
  delete process.env.AI_TURN_STRATEGY;
});

afterAll(() => {
  cleanupIntegrationEnvironment(paths);
});

// Behavior that must hold under either turn strategy.
describe.each(TURN_STRATEGIES)('executeTurnAction free action integration (%s)', (strategy) => {
  beforeEach(() => {
    process.env.AI_TURN_STRATEGY = strategy;
  });

  it('preserves custom action text, calls narration once, and persists the turn', async () => {
    const session = makeTestSession({
      id: `free-action-session-${strategy}`,
      party: [makeTestSession().party[0]],
      activeCharacterId: 'char-pip',
    });
    await insertSessionState(session);

    const action = 'I try to bribe the guard with a shiny coin';
    const result = await executeTurnAction(`free-action-session-${strategy}`, 'local', {
      action,
      statUsed: 'mischief',
      difficulty: 'easy',
    });

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }

    expect(result.body.actionAttempt.actionAttempt).toBe(action);
    expectTurnStrategy(result, strategy);
    expect(narratingMock(strategy)).toHaveBeenCalledTimes(1);
    expect(narrationInputFor(strategy)?.actionAttempt).toBe(action);
    expect(result.body.turnResult.narration).toBe(FIXED_NARRATION_OUTPUT.narration);
    expect(result.body.turnResult.choices).toHaveLength(3);
    expect(result.body.turnResult.imagePrompt).toBeNull();
    expect(result.body.turnResult.imageSuggested).toBe(false);

    const stored = await sessionRepository.getSession(`free-action-session-${strategy}`);
    expect(stored?.turn).toBe(2);
    expect(stored?.activeCharacterId).toBe('char-pip');
  });

  // The website confirms with the interpretation, MCP with the player's own words.
  it.each(['original', 'interpreted'] as const)('resolves a heal typed in Swedish as a heal (%s text sent)', async sent => {
    const id = `free-action-swedish-heal-${strategy}-${sent}`;
    const base = makeTestSession();
    const session = makeTestSession({ id, party: base.party.map(hero => ({ ...hero, hp: 3 })) });
    await insertSessionState(session);
    await sessionRepository.updateSession(id, {
      ...session,
      encounterState: {
        id: 'enc-1', name: 'Bark Boss', status: 'active', round: 1, areas: [],
        enemies: [{ id: 'boss', name: 'Bark Boss', role: 'boss', hp: 20, maxHp: 20, status: 'active' }],
      },
    });
    const originalAction = 'Jag kastar en läkande besvärjelse på hela gruppen';
    const interpretedAction = 'Pip casts a healing spell on the whole group';
    const previewId = storeActionPreview({
      sessionId: id, revision: (await sessionRepository.getSession(id))?.revision ?? 0, actingCharacterId: 'char-pip', kind: 'free_text',
      originalAction, interpretedAction, stat: 'magic', difficulty: 'easy', difficultyValue: 8,
    });
    const rollSpy = vi.spyOn(GameEngine, 'rollDice').mockReturnValue({ roll: 20, total: 21 });
    const action = sent === 'original' ? originalAction : interpretedAction;
    const result = await executeTurnAction(id, 'local', { action, statUsed: 'magic', previewId });
    rollSpy.mockRestore();

    expect(result.ok).toBe(true);
    const stored = await sessionRepository.getSession(id);
    expect(stored?.party.map(hero => hero.hp)).toEqual([9, 9]);
    expect(stored?.encounterState?.enemies[0].hp).toBe(20);
    expect((await turnHistoryRepository.getTurnHistory(id)).at(-1)?.lastAction?.actionAttempt).toBe(action);
  });

  it('resolves typed correct riddle answers without rolling', async () => {
    const session = makeTestSession({
      id: `free-action-riddle-session-${strategy}`,
      party: [makeTestSession().party[0]],
      activeCharacterId: 'char-pip',
    });
    await insertSessionState(session);
    await turnHistoryRepository.addTurnResult(`free-action-riddle-session-${strategy}`, {
      narration: 'Fiddlewick asks, "What runs but never walks?"',
      choices: [
        { label: 'Answer: a river', difficulty: 'normal', stat: 'mischief', difficultyValue: 12, riddleAnswer: 'a river', riddleCorrect: true },
        { label: 'Answer: a shadow', difficulty: 'normal', stat: 'mischief', difficultyValue: 12, riddleAnswer: 'a shadow', riddleCorrect: false },
        { label: 'Ask for a hint', difficulty: 'easy', stat: 'mischief', difficultyValue: 8 },
      ],
      imagePrompt: null,
      imageSuggested: false,
    }, null);

    const result = await executeTurnAction(`free-action-riddle-session-${strategy}`, 'local', {
      action: 'Solve the riddle with the answer: "A river"',
      statUsed: 'mischief',
      difficulty: 'normal',
      difficultyValue: 12,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }

    expect(result.body.actionAttempt.actionResult).toMatchObject({ success: true, roll: 0, statUsed: 'none' });
    expectTurnStrategy(result, strategy);
    expect(narrationInputFor(strategy)?.actionResult).toMatchObject({ success: true, statUsed: undefined });
  });

  it('infers helper and item bonuses from valid free-text references', async () => {
    const base = makeTestSession();
    const session = makeTestSession({
      id: `free-action-bonus-session-${strategy}`,
      party: [
        base.party[0],
        {
          ...base.party[1],
          inventory: [{ id: 'scroll-1', name: '📜 Enchanted Scroll', description: 'A protective spell', transferable: true, consumable: false }],
        },
      ],
      activeCharacterId: 'char-pip',
    });
    await insertSessionState(session);

    const result = await executeTurnAction(`free-action-bonus-session-${strategy}`, 'local', {
      action: 'Ask Zara to use the Enchanted Scroll while Pip slips past the guard',
      statUsed: 'mischief',
      difficulty: 'normal',
      difficultyValue: 14,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }

    expect(result.body.actionAttempt.actionResult.helperBonus).toBe(2);
    expect(result.body.actionAttempt.actionResult.helperCharacterName).toBe('Zara');
    expect(result.body.actionAttempt.actionResult.choiceItemBonus).toBe(2);
    expect(result.body.actionAttempt.actionResult.choiceItemName).toBe('📜 Enchanted Scroll');
    expect(result.body.actionAttempt.actionResult.choiceItemOwnerName).toBe('Zara');
    expect(result.body.actionAttempt.actionResult.characterBonus).toBeUndefined();
  });

  it('broadcasts dm_narrating with the same inferred free-text preview metadata', async () => {
    const base = makeTestSession();
    const session = makeTestSession({
      id: `free-action-sse-preview-session-${strategy}`,
      party: [
        base.party[0],
        {
          ...base.party[1],
          inventory: [{ id: 'scroll-1', name: '📜 Enchanted Scroll', description: 'A protective spell', transferable: true, consumable: false }],
        },
      ],
      activeCharacterId: 'char-pip',
    });
    await insertSessionState(session);

    const result = await executeTurnAction(`free-action-sse-preview-session-${strategy}`, 'local', {
      action: 'Ask Zara to use the Enchanted Scroll while Pip slips past the guard',
      statUsed: 'mischief',
      difficulty: 'normal',
      difficultyValue: 14,
    });

    expect(result.ok).toBe(true);
    const narratingCall = realtimeMocks.broadcastUpdate.mock.calls.find(call => call[1] === 'dm_narrating');
    expect(narratingCall).toBeTruthy();
    expect(narratingCall?.[2]).toMatchObject({
      action: 'Ask Zara to use the Enchanted Scroll while Pip slips past the guard',
      statUsed: 'mischief',
      difficulty: 'normal',
      difficultyValue: 14,
      helperBonus: 2,
      helperCharacterName: 'Zara',
      choiceItemBonus: 2,
      choiceItemName: '📜 Enchanted Scroll',
      choiceItemOwnerName: 'Zara',
    });
  });

  it('infers character edge from social and spotlight free-text actions', async () => {
    const session = makeTestSession({
      id: `free-action-edge-session-${strategy}`,
      party: [makeTestSession().party[0]],
      activeCharacterId: 'char-pip',
    });
    await insertSessionState(session);

    const socialResult = await executeTurnAction(`free-action-edge-session-${strategy}`, 'local', {
      action: 'Charm the guard with a warm halfling smile',
      statUsed: 'mischief',
      difficulty: 'normal',
      difficultyValue: 14,
    });

    expect(socialResult.ok).toBe(true);
    if (!socialResult.ok) {
      return;
    }

    expect(socialResult.body.actionAttempt.actionResult.characterBonus).toBe(2);
    expect(socialResult.body.actionAttempt.actionResult.characterBonusLabel).toBe('social edge');

    const stored = await sessionRepository.getSession(`free-action-edge-session-${strategy}`);
    expect(stored).toBeTruthy();
    if (!stored) {
      return;
    }
    stored.activeCharacterId = 'char-pip';
    await sessionRepository.updateSession(`free-action-edge-session-${strategy}`, stored);

    const spotlightResult = await executeTurnAction(`free-action-edge-session-${strategy}`, 'local', {
      action: 'Use Pip the Rogue training to vanish into the shadow',
      statUsed: 'mischief',
      difficulty: 'normal',
      difficultyValue: 14,
    });

    expect(spotlightResult.ok).toBe(true);
    if (!spotlightResult.ok) {
      return;
    }

    expect(spotlightResult.body.actionAttempt.actionResult.characterBonus).toBe(2);
    expect(spotlightResult.body.actionAttempt.actionResult.characterBonusLabel).toBe('spotlight');
  });
});

// A parallel-only repair: the monolith narrated a live foe that the engine then
// defeated, so narration and choices are rewritten. resolved_first narrates from the
// settled outcome instead (see resolvedFirst.integration.test.ts).
describe('executeTurnAction free action integration (parallel repairs)', () => {
  pinTurnStrategy('parallel');

  it('replaces stale combat narration and choices when auto-damage resolves an encounter', async () => {
    scriptTurnOutput({
      ...FIXED_NARRATION_OUTPUT,
      narration: 'The Ambusher snarls, wounded but fierce, lunging at Zara.',
      choices: [
        { label: 'Cast a precise missile at the Ambusher', difficulty: 'normal', stat: 'magic', difficultyValue: 13 },
        { label: 'Dive away from the Ambusher', difficulty: 'easy', stat: 'mischief', difficultyValue: 8 },
        { label: 'Distract the Ambusher', difficulty: 'hard', stat: 'mischief', difficultyValue: 15 },
      ],
      currentTensionLevel: 'high',
    });
    const session = makeTestSession({
      id: 'free-action-resolved-encounter-session',
      party: [makeTestSession().party[0], makeTestSession().party[1]],
      activeCharacterId: 'char-pip',
      storySummary: 'STORY SO FAR: The party is in a vault.\nNEXT PROMISED BEAT: Decipher the fractured runic entrance and confront the Ledger doorway.',
      encounterState: {
        id: 'enc-ambusher',
        name: 'Ambusher Skirmish',
        status: 'active',
        round: 1,
        enemies: [{ id: 'enemy-ambusher', name: 'Ambusher', role: 'standard', hp: 1, maxHp: 6, status: 'active' }],
        areas: [],
      },
    });
    await insertSessionState(session);
    // A natural 1 always fails, which made this test flaky (~5%): pin a success.
    const rollSpy = vi.spyOn(GameEngine, 'rollDice').mockReturnValue({ roll: 15, total: 20 });

    const result = await executeTurnAction('free-action-resolved-encounter-session', 'local', {
      action: 'Pip strikes the Ambusher with a precise blade thrust',
      statUsed: 'magic',
      difficulty: 'easy',
      difficultyValue: 1,
    });
    rollSpy.mockRestore();

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }

    expect(result.body.turnResult.narration).toContain('Ambusher collapses, defeated');
    const lootChange = result.body.turnResult.inventoryChanges?.find(
      (c: { characterName: string; type: string }) => c.characterName === 'Pip' && c.type === 'added'
    );
    expect(lootChange).toBeTruthy();
    const lootName = (lootChange!.itemName) as string;
    expect(result.body.turnResult.narration).toContain(`Pip claims ${lootName} from the aftermath`);
    expect(result.body.turnResult.narration).toContain(`${lootName} still hums with usable magic.`);
    expect(result.body.turnResult.narration).toContain('Now the party can decipher the fractured runic entrance and confront the Ledger doorway.');
    expect(result.body.turnResult.narration).not.toContain('wounded but fierce');
    expect(result.body.turnResult.choices.map((choice: { label: string }) => choice.label).join(' ')).not.toContain('Ambusher');
    expect(result.body.turnResult.choices).toHaveLength(3);
    expect(result.body.turnResult.inventoryChanges).toContainEqual({
      characterName: 'Pip',
      itemName: lootName,
      type: 'added',
    });
    expect(result.body.turnResult.encounterEnemyChanges?.[0]).toMatchObject({
      enemyName: 'Ambusher',
      newStatus: 'defeated',
    });
    const stored = await sessionRepository.getSession('free-action-resolved-encounter-session');
    expect(stored?.party[0].inventory.map(item => item.name)).toContain(lootName);
    expect(stored?.lastChoices.map(choice => choice.label).join(' ')).not.toContain('Ambusher');
    // A row without a format is long-lived, so winning the fight gives every hero XP.
    expect(stored?.adventure?.format).toBe('long_lived');
    expect(stored?.party.map(hero => hero.xp)).toEqual([25, 25]);
  });
});
