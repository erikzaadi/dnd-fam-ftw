import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { GameEngine } from '../../services/gameEngine.js';
import { turnHistoryRepository } from '../../repositories/turnHistoryRepository.js';
import { executeTurnAction } from '../../services/turnService.js';
import { FIXED_NARRATION_OUTPUT, TURN_STRATEGIES, expectTurnStrategy, scriptTurnOutput } from './mockNarrationProvider.js';
import { cleanupIntegrationEnvironment, insertSessionState, makeTestSession, setupIntegrationEnvironment, type IntegrationTestPaths } from './testSessionFixtures.js';

// The narrator says the same level on every turn outside combat; the saved danger level
// still follows the tension policy (tensionPolicy.ts).

vi.mock('../../providers/ai/AiProviderFactory.js', async () => {
  const { createStagedMockNarrationProvider } = await import('./mockNarrationProvider.js');
  return {
    createNarrationProvider: vi.fn(() => createStagedMockNarrationProvider()),
    createChatClientForTier: vi.fn(() => ({
      model: 'test-preview',
      client: { chat: { completions: { create: vi.fn(async () => ({ choices: [{ message: { content: 'Goblin' } }] })) } } },
    })),
  };
});

vi.mock('../../realtime/sessionEvents.js', () => ({
  broadcastUpdate: vi.fn(),
  broadcastSessionChanged: vi.fn(),
}));

let paths: IntegrationTestPaths;

beforeAll(() => {
  paths = setupIntegrationEnvironment('tension-policy');
});

beforeEach(() => {
  scriptTurnOutput({ ...FIXED_NARRATION_OUTPUT, currentTensionLevel: 'high' });
});

afterEach(() => {
  delete process.env.AI_TURN_STRATEGY;
  vi.restoreAllMocks();
});

afterAll(() => {
  cleanupIntegrationEnvironment(paths);
});

const playTurns = async (id: string, strategy: string, count: number) => {
  for (let i = 0; i < count; i++) {
    const result = await executeTurnAction(id, 'local', { action: 'Search the pantry shelves', statUsed: 'mischief', difficulty: 'normal', difficultyValue: 12 });
    expectTurnStrategy(result, strategy as typeof TURN_STRATEGIES[number]);
  }
  return (await turnHistoryRepository.getTurnHistory(id)).map(turn => turn.currentTensionLevel);
};

describe.each(TURN_STRATEGIES)('saved danger level (%s)', (strategy) => {
  beforeEach(() => {
    process.env.AI_TURN_STRATEGY = strategy;
  });

  it('never holds high on successes even when the narrator always says high', async () => {
    const id = `tension-success-${strategy}`;
    await insertSessionState(makeTestSession({ id }));
    vi.spyOn(GameEngine, 'rollDice').mockReturnValue({ roll: 18, total: 22 });

    const levels = await playTurns(id, strategy, 4);

    // A success may raise the level one step, but a success at the level the narrator
    // proposes is calm and drops a step, so high never lasts two turns.
    expect(levels).toEqual(['medium', 'high', 'medium', 'high']);
  });

  it('drops to low on successes when the narrator does not raise the level', async () => {
    scriptTurnOutput({ ...FIXED_NARRATION_OUTPUT, currentTensionLevel: 'low' });
    const id = `tension-success-calm-${strategy}`;
    await insertSessionState(makeTestSession({ id }));
    vi.spyOn(GameEngine, 'rollDice').mockReturnValue({ roll: 18, total: 22 });

    const levels = await playTurns(id, strategy, 3);

    expect(levels).toEqual(['low', 'low', 'low']);
  });

  it('never stays high for three turns in a row on failed rolls', async () => {
    const id = `tension-failure-${strategy}`;
    await insertSessionState(makeTestSession({ id }));
    vi.spyOn(GameEngine, 'rollDice').mockReturnValue({ roll: 2, total: 3 });

    const levels = await playTurns(id, strategy, 5);

    expect(levels[0]).toBe('medium');
    expect(levels.join(',')).not.toContain('high,high,high');
  });
});
