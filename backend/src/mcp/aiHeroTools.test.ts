import os from 'os';
import path from 'path';
import fs from 'fs';
import type { Server } from 'http';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getDb, initializeDatabase } from '../persistence/database.js';
import { operationRepository } from '../repositories/operationRepository.js';
import { turnHistoryRepository } from '../repositories/turnHistoryRepository.js';
import { runAcceptedTurnAction } from '../services/turnSubmissionService.js';
import { resetIdeasStateForTests } from '../services/ideasService.js';
import type { TurnResult } from '../types.js';
import { MockNarrationProvider } from '../providers/ai/narration/MockNarrationProvider.js';
import { resetMcpRateLimits } from './auth.js';
import { MCP_INSTRUCTIONS } from './server.js';
import { createPilot, insertSession, makeCallTool, setMcpTestEnv, startMcpServer } from './testHarness.js';

vi.mock('../services/turnSubmissionService.js', () => ({ runAcceptedTurnAction: vi.fn() }));

// AI heroes through MCP (#383): get_adventure shows who the AI plays, let_ai_hero_act
// plays one turn for an AI hero who is up, and create_adventure takes AI heroes.

const DB_PATH = path.join(os.tmpdir(), `dnd-mcp-ai-hero-test-${Date.now()}.sqlite`);

let server: Server;
let callTool: ReturnType<typeof makeCallTool>;
let pilot: ReturnType<typeof createPilot>;
let seq = 0;

type Response = Awaited<ReturnType<typeof callTool>>;
const structured = <T>(response: Response): T => response.body?.result?.structuredContent as T;
const isError = (response: Response) => response.body?.result?.isError === true;
const errorText = (response: Response) => response.body?.result?.content?.[0]?.text ?? '';

const IDEAS = [
  { label: 'Press the attack', difficulty: 'normal' as const, stat: 'might' as const },
  { label: 'Heal Pip with a soothing spell', difficulty: 'easy' as const, stat: 'magic' as const },
];

// Pip (family) and Zara (an AI healer); Zara is up unless familyUp, and this turn's ideas are stored.
const seed = (options: { familyUp?: boolean } = {}) => {
  const id = `ai-mcp-${++seq}`;
  const pipId = insertSession(id, pilot.namespaceId, `Goblin Throne ${seq}`);
  const zaraId = `${id}-zara`;
  getDb().prepare(
    'INSERT INTO characters (id, sessionId, name, class, species, quirk, hp, max_hp, might, magic, mischief, status, played_by, ai_role) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(zaraId, id, 'Zara', 'Cleric', 'Elf', 'Sings to plants', 10, 10, 1, 3, 1, 'active', 'ai', 'healer');
  // Pip is badly hurt, so a healer heals.
  getDb().prepare('UPDATE characters SET hp = 2 WHERE id = ?').run(pipId);
  const activeId = options.familyUp ? pipId : zaraId;
  getDb().prepare('UPDATE sessions SET activeCharacterId = ? WHERE id = ?').run(activeId, id);
  const turn: TurnResult = { narration: 'Pip trips over a pot.', choices: IDEAS, imagePrompt: null, imageSuggested: false, lastAction: null, turnType: 'normal' };
  const turnId = turnHistoryRepository.insertTurnResultSync(id, turn, pipId);
  turnHistoryRepository.setIdeasMetaSync(turnId, 0, activeId, false);
  return { id, pipId, zaraId };
};

// The per-grant daily counter that admitPaidCall bumps for every paid call.
const paidCallsToday = (): number => (getDb().prepare("SELECT COALESCE(SUM(count), 0) AS total FROM auth_rate_limits WHERE bucket LIKE 'mcp-paid:%'").get() as { total: number }).total;

beforeAll(() => {
  setMcpTestEnv(DB_PATH);
  initializeDatabase();
  pilot = createPilot('ai-heroes@example.com');
  const started = startMcpServer();
  server = started.server;
  callTool = makeCallTool(started.baseUrl);
});

beforeEach(() => {
  resetMcpRateLimits();
  resetIdeasStateForTests();
  vi.mocked(runAcceptedTurnAction).mockClear();
});

afterAll(() => {
  server?.close();
  fs.rmSync(DB_PATH, { force: true });
});

describe('get_adventure with AI heroes', () => {
  it('shows who plays each hero and that an AI hero is up', async () => {
    const { id } = seed();
    const res = await callTool(pilot.secret, 'get_adventure', { adventureId: id });
    const view = structured<{ activeHeroIsAi: boolean; party: { name: string; playedBy: string; aiRole: string | null }[] }>(res);
    expect(view.activeHeroIsAi).toBe(true);
    expect(view.party).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'Pip', playedBy: 'family', aiRole: null }),
      expect.objectContaining({ name: 'Zara', playedBy: 'ai', aiRole: 'healer' }),
    ]));
    expect(errorText(res)).toContain("On the player's next message call let_ai_hero_act");
  });

  it('is unchanged for a family hero who is up', async () => {
    const { id } = seed({ familyUp: true });
    const res = await callTool(pilot.secret, 'get_adventure', { adventureId: id });
    expect(structured<{ activeHeroIsAi: boolean }>(res).activeHeroIsAi).toBe(false);
    expect(res.body?.result?.content?.[0]?.text).not.toContain('let_ai_hero_act');
  });
});

describe('let_ai_hero_act', () => {
  it('plays one turn for the AI hero, picked by its role, and counts as a paid call', async () => {
    const { id, zaraId } = seed();
    const before = paidCallsToday();
    const res = await callTool(pilot.secret, 'let_ai_hero_act', { adventureId: id, expectedRevision: 0, requestId: 'ai-act-0001' });
    expect(isError(res)).toBe(false);
    const { operation } = structured<{ operation: { id: string; kind: string } }>(res);
    expect(operation.kind).toBe('action');
    expect(paidCallsToday()).toBe(before + 1);
    expect(runAcceptedTurnAction).toHaveBeenCalledTimes(1);
    const [, , , input, options] = vi.mocked(runAcceptedTurnAction).mock.calls[0];
    expect(input).toMatchObject({ action: 'Heal Pip with a soothing spell', characterId: zaraId });
    expect(options).toEqual({ playedByAi: true });

    // The same request id replays the operation instead of playing again.
    const replay = await callTool(pilot.secret, 'let_ai_hero_act', { adventureId: id, expectedRevision: 0, requestId: 'ai-act-0001' });
    expect(structured<{ operation: { id: string }; replayed: boolean }>(replay)).toMatchObject({ operation: { id: operation.id }, replayed: true });
    expect(runAcceptedTurnAction).toHaveBeenCalledTimes(1);
  });

  it('passes the player\'s hint on, and refuses one that is too long', async () => {
    process.env.TEST_AI_MOCK = 'true';
    const generateIdeas = vi.spyOn(MockNarrationProvider.prototype, 'generateIdeas');
    try {
      const { id } = seed();
      const act = (hint: string) => callTool(pilot.secret, 'let_ai_hero_act', { adventureId: id, expectedRevision: 0, requestId: 'ai-act-hint', hint });
      expect(isError(await act('x'.repeat(201)))).toBe(true);
      expect(generateIdeas).not.toHaveBeenCalled();
      expect(isError(await act('maybe Zara should look after Pip'))).toBe(false);
      expect(generateIdeas).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ familyHint: 'maybe Zara should look after Pip' }));
      const [, , , input, options] = vi.mocked(runAcceptedTurnAction).mock.calls[0];
      expect(options).toEqual({ playedByAi: true, hintedIdea: expect.objectContaining({ id: input.choiceId, label: input.action }) });
      expect(errorText(await act('something else'))).toContain('request_id_conflict');
    } finally {
      delete process.env.TEST_AI_MOCK;
      generateIdeas.mockRestore();
    }
  });

  it('is refused for a family hero', async () => {
    const { id } = seed({ familyUp: true });
    const res = await callTool(pilot.secret, 'let_ai_hero_act', { adventureId: id, expectedRevision: 0, requestId: 'ai-act-0002' });
    expect(isError(res)).toBe(true);
    expect(errorText(res)).toContain('preview it');
    expect(runAcceptedTurnAction).not.toHaveBeenCalled();
    expect(operationRepository.getActive(id)).toBeFalsy();
  });

  it('is refused for a stale revision', async () => {
    const { id } = seed();
    const res = await callTool(pilot.secret, 'let_ai_hero_act', { adventureId: id, expectedRevision: 4, requestId: 'ai-act-0003' });
    expect(isError(res)).toBe(true);
    expect(errorText(res)).toContain('get_adventure');
    expect(runAcceptedTurnAction).not.toHaveBeenCalled();
  });

  it('needs the play scope', async () => {
    const reader = createPilot('ai-heroes-read@example.com', []);
    const { id } = seed();
    const res = await callTool(reader.secret, 'let_ai_hero_act', { adventureId: id, expectedRevision: 0, requestId: 'ai-act-0004' });
    expect(isError(res)).toBe(true);
    expect(runAcceptedTurnAction).not.toHaveBeenCalled();
  });

  it('says in get_operation when an AI hero is up next', async () => {
    const { id } = seed();
    const { operation } = structured<{ operation: { id: string } }>(
      await callTool(pilot.secret, 'let_ai_hero_act', { adventureId: id, expectedRevision: 0, requestId: 'ai-act-0005' }));
    const turnId = turnHistoryRepository.insertTurnResultSync(id, {
      narration: 'Zara hums and Pip feels better.',
      choices: [],
      imagePrompt: null,
      imageSuggested: false,
      playedByAi: true,
      lastAction: { actionAttempt: 'Heal Pip with a soothing spell', actionResult: { success: true, roll: 15, statUsed: 'magic', difficultyTarget: 10 } },
    }, `${id}-zara`, operation.id);
    operationRepository.completeSync(operation.id, turnId, 1);

    const res = await callTool(pilot.secret, 'get_operation', { adventureId: id, operationId: operation.id, waitSeconds: 0 });
    const view = structured<{ nextHero: { name: string; isAi: boolean } | null; turns: { playedByAi: boolean }[] }>(res);
    expect(view.turns).toEqual([expect.objectContaining({ playedByAi: true })]);
    // runAcceptedTurnAction is mocked, so Zara is still up.
    expect(view.nextHero).toEqual({ name: 'Zara', isAi: true });
    // The player hears the scene before Zara acts (#517).
    expect(errorText(res)).toContain('Zara, an AI hero, is up next, and stop');
  });

  it('tells every assistant to wait for the player\'s next message (#517)', () => {
    expect(MCP_INSTRUCTIONS).toContain("On the player's next message call let_ai_hero_act, unless that message is an action for the AI hero");
    expect(MCP_INSTRUCTIONS).not.toContain('instead of asking the player');
  });

  it('names the two ways to tell AI turns, turn by turn by default (#672)', async () => {
    expect(MCP_INSTRUCTIONS).toContain('turn by turn, the default: one AI turn per reply');
    expect(MCP_INSTRUCTIONS).toContain('unless the player asked for AI turns in a row');
    expect(MCP_INSTRUCTIONS).toContain("tell every turn's roll, result and changes");
    for (const word of ['in a row', 'untilFamilyHero', 'one short recap', 'stopBeforeHeroId']) {
      expect(MCP_INSTRUCTIONS).toContain(word);
    }
    expect(MCP_INSTRUCTIONS).not.toMatch(/as it lands|afterTurnId/);
    const res = await callTool(pilot.secret, 'get_adventure', { adventureId: seed().id });
    const text = res.body?.result?.content?.[0]?.text;
    expect(text).toContain('Only if the player asked for AI turns in a row and is not playing Zara themselves');
    expect(text).toContain('tell every turn in one short recap');
    expect(text).not.toContain('as it lands');
  });

  it('lets an assistant offer to keep an AI hero the player just played (#526)', () => {
    expect(MCP_INSTRUCTIONS).toContain('you may offer once per hero, in a line after the turn, to let the family play that hero from now on');
    expect(MCP_INSTRUCTIONS).toContain('call edit_hero with playedBy family only on their yes');
  });
});

describe('create_adventure with AI heroes', () => {
  it('refuses a party with no family hero before reserving anything', async () => {
    const res = await callTool(pilot.secret, 'create_adventure', {
      premise: 'A silly forest adventure',
      heroes: [{ name: 'Zara', class: 'Cleric', species: 'Elf', playedBy: 'ai', aiRole: 'healer' }],
      requestId: 'ai-create-0001',
    });
    expect(isError(res)).toBe(true);
    expect(errorText(res)).toContain('at least one hero the family plays');
  });

  it('refuses aiRole on a family hero', async () => {
    const res = await callTool(pilot.secret, 'create_adventure', {
      premise: 'A silly forest adventure',
      heroes: [{ name: 'Pip', class: 'Bard', species: 'Gnome', aiRole: 'tank' }],
      requestId: 'ai-create-0002',
    });
    expect(isError(res)).toBe(true);
    expect(errorText(res)).toContain('aiRole is only for an AI hero');
  });
});

describe('buildDescribedHero', () => {
  it('stores an AI hero with its role, helper by default, and a family hero without one', async () => {
    const { buildDescribedHero } = await import('../services/adventureCreationService.js');
    expect(buildDescribedHero({ name: 'Zara', class: 'Cleric', species: 'Elf', playedBy: 'ai', aiRole: 'healer' }, 's1')).toMatchObject({ playedBy: 'ai', aiRole: 'healer' });
    expect(buildDescribedHero({ name: 'Bo', class: 'Knight', species: 'Dwarf', playedBy: 'ai' }, 's1')).toMatchObject({ playedBy: 'ai', aiRole: 'helper' });
    const family = buildDescribedHero({ name: 'Pip', class: 'Bard', species: 'Gnome', playedBy: 'family' }, 's1');
    expect(family.playedBy).toBeUndefined();
    expect(family.aiRole).toBeUndefined();
  });
});
