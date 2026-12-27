import type { Server } from 'http';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getConfig } from '../../config/env.js';
import { resetMcpRateLimits } from '../../mcp/auth.js';
import { createPilot, insertSession, makeCallTool, setMcpTestEnv, startMcpServer } from '../../mcp/testHarness.js';
import { getDb } from '../../persistence/database.js';
import { sessionRepository } from '../../repositories/sessionRepository.js';
import { turnHistoryRepository } from '../../repositories/turnHistoryRepository.js';
import { resetIdeasStateForTests } from '../../services/ideasService.js';
import type { TurnResult } from '../../types.js';
import { FIXED_NARRATION_OUTPUT, mockGenerateTurn, pinTurnStrategy, resetMockNarrationProvider } from './mockNarrationProvider.js';
import { cleanupIntegrationEnvironment, setupIntegrationEnvironment, type IntegrationTestPaths } from './testSessionFixtures.js';

// let_ai_hero_act with untilFamilyHero (#647) against the real turn pipeline, with
// narration and ideas mocked.

const { generateIdeas } = vi.hoisted(() => ({ generateIdeas: vi.fn() }));

vi.mock('../../providers/ai/AiProviderFactory.js', async () => {
  const { createMockNarrationProvider } = await import('./mockNarrationProvider.js');
  return {
    createNarrationProvider: vi.fn(() => ({ ...createMockNarrationProvider(), generateIdeas })),
    createChatClientForTier: vi.fn(() => {
      throw new Error('no model in tests');
    }),
  };
});

pinTurnStrategy('parallel');

const IDEAS = [
  { label: 'Press the attack', difficulty: 'normal' as const, stat: 'might' as const },
  { label: 'Hum a brave tune', difficulty: 'easy' as const, stat: 'magic' as const },
];

let paths: IntegrationTestPaths;
let server: Server;
let callTool: ReturnType<typeof makeCallTool>;
let pilot: ReturnType<typeof createPilot>;
let seq = 0;

type OperationView = {
  done: boolean;
  operation: { id: string; status: string; errorCode: string | null; resultRevision: number };
  turns: { turnId: number; heroName: string; playedByAi: boolean }[];
  revision: number;
  message: string | null;
  nextHero: { name: string; isAi: boolean } | null;
};
type Response = Awaited<ReturnType<typeof callTool>>;
const structured = <T>(response: Response): T => {
  expect(response.body?.result?.isError, response.text).toBeFalsy();
  return response.body?.result?.structuredContent as T;
};
const errorText = (response: Response) => {
  expect(response.body?.result?.isError).toBe(true);
  return response.body?.result?.content?.[0]?.text ?? '';
};

// Pip (family) first, then the others in order. The first AI hero is up, with stored ideas.
const seed = (heroes: { name: string; ai: boolean }[] = [{ name: 'Ann', ai: true }, { name: 'Ben', ai: true }, { name: 'Cat', ai: true }]) => {
  const id = `run-${++seq}`;
  const pipId = insertSession(id, pilot.namespaceId, `Run ${seq}`);
  for (const hero of heroes) {
    getDb().prepare(
      'INSERT INTO characters (id, sessionId, name, class, species, quirk, hp, max_hp, might, magic, mischief, status, played_by, ai_role) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    ).run(`${id}-${hero.name}`, id, hero.name, 'Knight', 'Elf', 'Sings', 10, 10, 2, 2, 2, 'active', hero.ai ? 'ai' : 'family', hero.ai ? 'helper' : null);
  }
  const activeId = `${id}-${heroes[0].name}`;
  getDb().prepare('UPDATE sessions SET activeCharacterId = ? WHERE id = ?').run(activeId, id);
  const turn: TurnResult = { narration: 'A door creaks.', choices: IDEAS, imagePrompt: null, imageSuggested: false, lastAction: null, turnType: 'normal' };
  turnHistoryRepository.setIdeasMetaSync(turnHistoryRepository.insertTurnResultSync(id, turn, pipId), 0, activeId, false);
  return { id, pipId, heroId: (name: string) => `${id}-${name}` };
};

const act = (id: string, args: Record<string, unknown> = {}) =>
  callTool(pilot.secret, 'let_ai_hero_act', { adventureId: id, expectedRevision: 0, requestId: `run-request-${id}`, untilFamilyHero: true, ...args });
const finish = async (id: string, response: Response): Promise<OperationView> => {
  const { operation } = structured<{ operation: { id: string } }>(response);
  return structured<OperationView>(await callTool(pilot.secret, 'get_operation', { adventureId: id, operationId: operation.id, waitSeconds: 20 }));
};
const names = (view: OperationView) => view.turns.map(turn => turn.heroName);
const paidCalls = () => (getDb().prepare("SELECT COALESCE(SUM(count), 0) AS total FROM auth_rate_limits WHERE bucket LIKE 'mcp-paid:%'").get() as { total: number }).total;

beforeAll(() => {
  setMcpTestEnv();
  paths = setupIntegrationEnvironment('mcp-ai-run');
  pilot = createPilot('ai-run@example.com');
  const started = startMcpServer();
  server = started.server;
  callTool = makeCallTool(started.baseUrl);
});

beforeEach(() => {
  resetMockNarrationProvider();
  resetMcpRateLimits();
  resetIdeasStateForTests();
  generateIdeas.mockReset().mockResolvedValue({ choices: IDEAS, degraded: false });
  // The same roll every time, so runs can be compared with single calls.
  vi.spyOn(Math, 'random').mockReturnValue(0.7);
});

afterEach(() => {
  vi.restoreAllMocks();
});

afterAll(() => {
  server?.close();
  cleanupIntegrationEnvironment(paths);
});

describe('let_ai_hero_act untilFamilyHero', () => {
  it('plays all three AI heroes in one operation, like three single calls, each paid for', async () => {
    const run = seed();
    const before = paidCalls();
    const view = await finish(run.id, await act(run.id));
    expect(view).toMatchObject({ done: true, operation: { status: 'completed', resultRevision: 3 }, revision: 3, nextHero: { name: 'Pip', isAi: false } });
    expect(names(view)).toEqual(['Ann', 'Ben', 'Cat']);
    expect(view.turns.every(turn => turn.playedByAi)).toBe(true);
    expect(paidCalls()).toBe(before + 3);

    const single = seed();
    for (const revision of [0, 1, 2]) {
      const one = await finish(single.id, await act(single.id, { untilFamilyHero: undefined, expectedRevision: revision, requestId: `single-${revision}-request` }));
      expect(one.turns).toHaveLength(1);
    }
    const summary = async (id: string) => {
      const history = await turnHistoryRepository.getTurnHistory(id);
      const session = await sessionRepository.getSession(id);
      return {
        turns: history.map(turn => ({ action: turn.lastAction, hp: turn.hpChanges, narration: turn.narration })),
        party: session?.party.map(({ name, hp, status, inventory }) => ({ name, hp, status, inventory })),
        turn: session?.turn,
      };
    };
    expect(await summary(run.id)).toEqual(await summary(single.id));
  });

  it('asks for ideas between its own turns when a turn left none', async () => {
    const { id } = seed();
    mockGenerateTurn.mockResolvedValue({ ...FIXED_NARRATION_OUTPUT, choices: [] });
    const view = await finish(id, await act(id));
    expect(names(view)).toEqual(['Ann', 'Ben', 'Cat']);
    expect(generateIdeas).toHaveBeenCalledTimes(2);
  });

  it('stops at a family hero in a mixed party, and at maxTurns', async () => {
    const mixed = seed([{ name: 'Ann', ai: true }, { name: 'Bo', ai: false }, { name: 'Cat', ai: true }]);
    const view = await finish(mixed.id, await act(mixed.id));
    expect(names(view)).toEqual(['Ann']);
    expect(view.nextHero).toEqual({ name: 'Bo', isAi: false });

    const capped = seed();
    expect(names(await finish(capped.id, await act(capped.id, { maxTurns: 2 })))).toEqual(['Ann', 'Ben']);
  });

  it('stops before the AI hero the player will play', async () => {
    const { id, heroId } = seed();
    const view = await finish(id, await act(id, { stopBeforeHeroId: heroId('Cat') }));
    expect(names(view)).toEqual(['Ann', 'Ben']);
    expect(view).toMatchObject({ operation: { status: 'completed' }, nextHero: { name: 'Cat', isAi: true } });

    const other = seed();
    expect(errorText(await act(other.id, { stopBeforeHeroId: other.heroId('Ann') }))).toContain('already up');
    expect(errorText(await act(other.id, { stopBeforeHeroId: 'nobody' }))).toContain('not a hero in this party');
    expect(errorText(await act(other.id, { untilFamilyHero: undefined, maxTurns: 2 }))).toContain('untilFamilyHero');
    expect(errorText(await act(other.id, { expectedRevision: 7 }))).toContain('moved on');
    expect(sessionRepository.getRevision(other.id)).toBe(0);
  });

  it('plays nothing after the turn that ends the adventure', async () => {
    const { id, pipId, heroId } = seed();
    // No rescues at this difficulty, and only Ann still stands: her failed roll wipes the party.
    getDb().prepare("UPDATE sessions SET difficulty = 'zug-ma-geddon' WHERE id = ?").run(id);
    getDb().prepare("UPDATE characters SET hp = 0, status = 'downed' WHERE id IN (?, ?, ?)").run(pipId, heroId('Ben'), heroId('Cat'));
    getDb().prepare('UPDATE characters SET hp = 1 WHERE id = ?').run(heroId('Ann'));
    vi.spyOn(Math, 'random').mockReturnValue(0);
    mockGenerateTurn.mockResolvedValue({ ...FIXED_NARRATION_OUTPUT, suggestedDamage: 5 });
    const view = await finish(id, await act(id));
    expect(names(view)).toEqual(['Ann']);
    expect(view).toMatchObject({ operation: { status: 'completed' }, nextHero: null });
    expect((await sessionRepository.getSession(id))?.gameOver).toBe(true);
  });

  it('stops when a hero has a trait to pick', async () => {
    const { id, pipId } = seed();
    getDb().prepare("UPDATE sessions SET adventure_format = 'long_lived' WHERE id = ?").run(id);
    sessionRepository.setTraitOfferIfMissing(id, pipId, { level: 3, options: [{ name: 'Light Step', description: 'Hard to hear coming.' }] });
    expect((await sessionRepository.getSession(id))?.party.find(hero => hero.id === pipId)?.traitOffer).toBeTruthy();
    const view = await finish(id, await act(id));
    expect(names(view)).toEqual(['Ann']);
    expect(view.nextHero).toEqual({ name: 'Ben', isAi: true });
  });

  it('replays the same requestId without playing again', async () => {
    const { id } = seed();
    const first = await finish(id, await act(id));
    const replay = await act(id);
    expect(structured<{ replayed: boolean; operation: { id: string } }>(replay)).toMatchObject({ replayed: true, operation: { id: first.operation.id } });
    expect(sessionRepository.getRevision(id)).toBe(3);
    expect(errorText(await act(id, { maxTurns: 1 }))).toContain('requestId');
  });

  it('keeps the saved turns when a later one is refused or fails, and carries on with a new call', async () => {
    const refused = seed();
    const bucket = 'mcp-paid:%';
    const saved = paidCalls();
    getDb().prepare('UPDATE auth_rate_limits SET count = ? WHERE bucket LIKE ?').run(getConfig().MCP_DAILY_PAID_CALLS_PER_TOKEN - 1, bucket);
    const view = await finish(refused.id, await act(refused.id));
    expect(view).toMatchObject({ done: true, operation: { status: 'failed', errorCode: 'token_daily_limit', resultRevision: 1 }, revision: 1 });
    expect(names(view)).toEqual(['Ann']);
    expect(view.message).toContain('The turns it returned are saved');
    getDb().prepare('UPDATE auth_rate_limits SET count = ? WHERE bucket LIKE ?').run(saved, bucket);

    const failing = seed();
    generateIdeas.mockRejectedValueOnce(new Error('provider down'));
    mockGenerateTurn.mockResolvedValue({ ...FIXED_NARRATION_OUTPUT, choices: [] });
    const partial = await finish(failing.id, await act(failing.id));
    expect(partial).toMatchObject({ operation: { status: 'failed', errorCode: 'ideas_unavailable' }, revision: 1 });
    expect(names(partial)).toEqual(['Ann']);
    const rest = await finish(failing.id, await act(failing.id, { expectedRevision: 1, requestId: 'carry-on-request' }));
    expect(names(rest)).toEqual(['Ben', 'Cat']);
  });
});
