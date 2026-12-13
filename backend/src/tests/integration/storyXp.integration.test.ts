import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getDb } from '../../persistence/database.js';
import { sessionRepository } from '../../repositories/sessionRepository.js';
import { turnHistoryRepository } from '../../repositories/turnHistoryRepository.js';
import { writeAdventureFormatChangeSync } from '../../services/encounterXpBackPay.js';
import { GameEngine } from '../../services/gameEngine.js';
import { executeTurnAction } from '../../services/turnService.js';
import type { NarrationChoice } from '../../providers/ai/narration/NarrationProvider.js';
import { FIXED_NARRATION_OUTPUT, TURN_STRATEGIES, scriptTurnOutput } from './mockNarrationProvider.js';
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
  vi.restoreAllMocks();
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

const LANTERN = { id: 'item-lantern', name: 'Brass Lantern', description: 'A dented lantern', statBonuses: {} };

const scriptDeal = (npc: string, received = 'Smuggler Map'): void => scriptTurnOutput({
  ...FIXED_NARRATION_OUTPUT,
  narration: `Pip swaps the lantern with ${npc} for a ${received}.`,
  suggestedInventoryRemove: { characterName: 'Pip', itemName: 'Brass Lantern', toNpcName: npc },
  suggestedInventoryAdd: { name: received, description: 'Worth having', statBonuses: {}, targetCharacterName: 'Pip', fromNpcName: npc },
});

const seedDeal = async (id: string, extraItems = 0): Promise<void> => {
  const base = makeTestSession({ id });
  const lanterns = [LANTERN, ...Array.from({ length: extraItems }, (_, i) => ({ ...LANTERN, id: `${LANTERN.id}-${i}` }))];
  await insertSessionState({ ...base, party: base.party.map(hero => hero.id === 'char-pip' ? { ...hero, inventory: lanterns } : hero) });
  getDb().prepare('UPDATE sessions SET adventure_format = ? WHERE id = ?').run('long_lived', id);
};

const roll = (success: boolean) => vi.spyOn(GameEngine, 'rollDice').mockReturnValue(success ? { roll: 18, total: 22 } : { roll: 1, total: 2 });

describe.each(TURN_STRATEGIES)('story XP for NPC deals (%s)', (strategy) => {
  beforeEach(() => {
    process.env.AI_TURN_STRATEGY = strategy;
  });

  it('pays every hero 15 XP for a deal with a named NPC, once per NPC per chapter', async () => {
    const id = `story-xp-deal-${strategy}`;
    await seedDeal(id, 1);
    roll(true);
    scriptDeal('Old Mags');
    expect(await act(id, 'Pip trades the lantern to Old Mags for her map')).toMatchObject({ ok: true });
    const after = (await sessionRepository.getSession(id))!;
    expect(after.party.map(hero => hero.xp ?? 0)).toEqual([15, 15]);
    expect(after.adventure?.storyXpAwards).toEqual([{ kind: 'npc_deal', key: 'old mags', paid: true }]);
    // The NPC's name is a deal signal only; it never ends up on the item.
    expect(after.party[0].inventory.find(item => item.name === 'Smuggler Map')).not.toHaveProperty('fromNpcName');

    // A second deal with the same NPC this chapter pays nothing.
    scriptDeal('Old Mags', 'Rusty Key');
    expect(await act(id, 'Pip trades another lantern to Old Mags for a key')).toMatchObject({ ok: true });
    const second = (await sessionRepository.getSession(id))!;
    expect(second.party[0].inventory.map(item => item.name)).toContain('Rusty Key');
    expect(second.party.map(hero => hero.xp ?? 0)).toEqual([15, 15]);
  });

  it('pays nothing when the roll fails', async () => {
    const id = `story-xp-deal-failed-${strategy}`;
    await seedDeal(id);
    roll(false);
    scriptDeal('Old Mags');
    expect(await act(id, 'Pip tries to haggle with Old Mags')).toMatchObject({ ok: true });
    expect(await partyXp(id)).toEqual([0, 0]);
  });

  it('pays nothing when the narration claims a deal but the hero had nothing to give', async () => {
    const id = `story-xp-deal-empty-${strategy}`;
    await seedDeal(id);
    const session = (await sessionRepository.getSession(id))!;
    await sessionRepository.updateSession(id, { ...session, party: session.party.map(hero => ({ ...hero, inventory: [] })) });
    roll(true);
    scriptDeal('Old Mags');
    expect(await act(id, 'Pip shakes hands with Old Mags')).toMatchObject({ ok: true });
    // The map still arrives, but nothing went the other way, so it is a gift, not a deal.
    expect((await sessionRepository.getSession(id))!.party.map(hero => [hero.xp ?? 0, hero.inventory.length])).toEqual([[0, 1], [0, 0]]);
  });
});

const fight = (id: string) => ({
  id,
  name: `${id} skirmish`,
  status: 'active' as const,
  round: 1,
  enemies: [{ id: `${id}-goblin`, name: 'Goblin', role: 'standard' as const, hp: 1, maxHp: 6, status: 'active' as const }],
  areas: [],
});

const startFight = async (sessionId: string, encounterId: string): Promise<void> => {
  const session = (await sessionRepository.getSession(sessionId))!;
  await sessionRepository.updateSession(sessionId, { ...session, activeCharacterId: 'char-pip', encounterState: fight(encounterId) });
};

const levels = async (id: string) => (await sessionRepository.getSession(id))!.party.map(hero => [hero.level ?? 1, hero.xp ?? 0, hero.max_hp]);

describe.each(TURN_STRATEGIES)('a fresh long-lived party reaches level 2 in one game night (%s)', (strategy) => {
  beforeEach(() => {
    process.env.AI_TURN_STRATEGY = strategy;
    roll(true);
  });

  it('after two won fights, before any finale', async () => {
    const id = `story-xp-two-fights-${strategy}`;
    await seedDeal(id);
    await startFight(id, 'enc-1');
    expect(await act(id, 'Pip strikes the Goblin with a quick dagger thrust')).toMatchObject({ ok: true });
    expect(await levels(id)).toEqual([[1, 25, 10], [1, 25, 10]]);

    await startFight(id, 'enc-2');
    expect(await act(id, 'Pip strikes the Goblin with a quick dagger thrust')).toMatchObject({ ok: true });
    expect(await levels(id)).toEqual([[2, 50, 12], [2, 50, 12]]);
    expect((await sessionRepository.getSession(id))!.adventure?.resolution).toBeUndefined();
  });

  it('after one won fight, a solved riddle and a deal with an NPC', async () => {
    const id = `story-xp-mixed-${strategy}`;
    await seedDeal(id);
    await startFight(id, 'enc-1');
    expect(await act(id, 'Pip strikes the Goblin with a quick dagger thrust')).toMatchObject({ ok: true });

    await turnHistoryRepository.addTurnResult(id, {
      narration: 'Fiddlewick asks, "What runs but never walks?"',
      choices: RIDDLE_CHOICES,
      imagePrompt: null,
      imageSuggested: false,
    }, null);
    expect(await act(id, 'a river')).toMatchObject({ ok: true });
    expect(await levels(id)).toEqual([[1, 40, 10], [1, 40, 10]]);

    const session = (await sessionRepository.getSession(id))!;
    await sessionRepository.updateSession(id, { ...session, activeCharacterId: 'char-pip' });
    scriptDeal('Old Mags');
    expect(await act(id, 'Pip trades the lantern to Old Mags for her map')).toMatchObject({ ok: true });
    expect(await levels(id)).toEqual([[2, 55, 12], [2, 55, 12]]);
  });
});
