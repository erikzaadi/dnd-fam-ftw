import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getDb } from '../../persistence/database.js';
import { sessionRepository } from '../../repositories/sessionRepository.js';
import { turnHistoryRepository } from '../../repositories/turnHistoryRepository.js';
import { writeAdventureFormatChangeSync } from '../../services/encounterXpBackPay.js';
import { executeTurnAction } from '../../services/turnService.js';
import type { NarrationChoice } from '../../providers/ai/narration/NarrationProvider.js';
import { TURN_STRATEGIES, scriptTurnOutput } from './mockNarrationProvider.js';
import { cleanupIntegrationEnvironment, insertSessionState, makeTestSession, setupIntegrationEnvironment, type IntegrationTestPaths } from './testSessionFixtures.js';

vi.mock('../../providers/ai/AiProviderFactory.js', async () => {
  const { createStagedMockNarrationProvider } = await import('./mockNarrationProvider.js');
  return {
    createNarrationProvider: vi.fn(() => createStagedMockNarrationProvider()),
    createChatClientForTier: vi.fn(),
  };
});

vi.mock('../../realtime/sessionEvents.js', () => ({
  broadcastUpdate: vi.fn(),
  broadcastSessionChanged: vi.fn(),
}));

let paths: IntegrationTestPaths;

beforeAll(() => {
  paths = setupIntegrationEnvironment('story-xp');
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

const RIDDLE_CHOICES: NarrationChoice[] = [
  { label: 'Answer: a river', difficulty: 'normal', stat: 'mischief', difficultyValue: 12, riddleAnswer: 'a river', riddleCorrect: true },
  { label: 'Answer: a shadow', difficulty: 'normal', stat: 'mischief', difficultyValue: 12, riddleAnswer: 'a shadow', riddleCorrect: false },
];

const seedRiddle = async (id: string, format: 'long_lived' | 'one_evening'): Promise<void> => {
  await insertSessionState(makeTestSession({ id }));
  getDb().prepare('UPDATE sessions SET adventure_format = ? WHERE id = ?').run(format, id);
  await turnHistoryRepository.addTurnResult(id, {
    narration: 'Fiddlewick asks, "What runs but never walks?"',
    choices: RIDDLE_CHOICES,
    imagePrompt: null,
    imageSuggested: false,
  }, null);
};

const act = (sessionId: string, action: string) => executeTurnAction(sessionId, 'local', { action, statUsed: 'mischief', difficulty: 'normal', difficultyValue: 12 });

const partyXp = async (id: string) => (await sessionRepository.getSession(id))!.party.map(hero => hero.xp ?? 0);

describe.each(TURN_STRATEGIES)('story XP for riddles (%s)', (strategy) => {
  beforeEach(() => {
    process.env.AI_TURN_STRATEGY = strategy;
  });

  it('pays every hero 15 XP once for a correct answer in a long-lived chapter', async () => {
    const id = `story-xp-riddle-${strategy}`;
    await seedRiddle(id, 'long_lived');
    expect(await act(id, 'a river')).toMatchObject({ ok: true });
    expect(await partyXp(id)).toEqual([15, 15]);
    expect((await sessionRepository.getSession(id))!.adventure?.storyXpAwards).toEqual([expect.objectContaining({ kind: 'riddle_solved', paid: true })]);

    // The riddle is closed: the same words are an ordinary action and pay nothing more.
    expect(await act(id, 'a river')).toMatchObject({ ok: true });
    expect(await partyXp(id)).toEqual([15, 15]);
  });

  it('pays nothing for a wrong answer', async () => {
    const id = `story-xp-wrong-${strategy}`;
    await seedRiddle(id, 'long_lived');
    expect(await act(id, 'The answer is a shadow')).toMatchObject({ ok: true });
    expect(await partyXp(id)).toEqual([0, 0]);
  });

  it('records a riddle solved in a one-evening chapter and pays it once on switching to long-lived', async () => {
    const id = `story-xp-backpay-${strategy}`;
    await seedRiddle(id, 'one_evening');
    expect(await act(id, 'a river')).toMatchObject({ ok: true });
    expect(await partyXp(id)).toEqual([0, 0]);

    const session = (await sessionRepository.getSession(id))!;
    const switched = writeAdventureFormatChangeSync(session, { ...session.adventure!, format: 'long_lived' });
    expect(switched.paidStoryAwards).toHaveLength(1);
    expect(await partyXp(id)).toEqual([15, 15]);

    // Switching away and back again pays nothing more.
    const longLived = (await sessionRepository.getSession(id))!;
    writeAdventureFormatChangeSync(longLived, { ...longLived.adventure!, format: 'one_evening' });
    const oneEvening = (await sessionRepository.getSession(id))!;
    expect(writeAdventureFormatChangeSync(oneEvening, { ...oneEvening.adventure!, format: 'long_lived' }).paidStoryAwards).toEqual([]);
    expect(await partyXp(id)).toEqual([15, 15]);
  });
});
