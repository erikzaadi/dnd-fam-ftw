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
import { resetMcpRateLimits } from './auth.js';
import { createPilot, insertSession, makeCallTool, setMcpTestEnv, startMcpServer } from './testHarness.js';

vi.mock('../services/turnSubmissionService.js', () => ({ runAcceptedTurnAction: vi.fn() }));
const generateIdeas = vi.hoisted(() => vi.fn());
vi.mock('../providers/ai/AiProviderFactory.js', async importOriginal => ({
  ...await importOriginal<typeof import('../providers/ai/AiProviderFactory.js')>(),
  createNarrationProvider: () => ({ generateIdeas }),
}));

// "Give me ideas" through MCP (#435): get_ideas returns the turn's ready actions, and
// confirm_action plays one by its ideaId as a suggested choice.

const DB_PATH = path.join(os.tmpdir(), `dnd-mcp-ideas-test-${Date.now()}.sqlite`);

let server: Server;
let callTool: ReturnType<typeof makeCallTool>;
let pilot: ReturnType<typeof createPilot>;
let other: ReturnType<typeof createPilot>;
let seq = 0;

type Response = Awaited<ReturnType<typeof callTool>>;
type Ideas = { heroId: string; heroName: string; ideas: { ideaId: number; text: string; stat: string; difficulty: string; target: number | null; riddleAnswer: boolean; trait: string | null }[]; revision: number };
const structured = <T>(response: Response): T => response.body?.result?.structuredContent as T;
const isError = (response: Response) => response.body?.result?.isError === true;
const text = (response: Response) => response.body?.result?.content?.[0]?.text ?? '';

const IDEAS = [
  { label: 'Dance past the troll', difficulty: 'normal' as const, stat: 'mischief' as const, difficultyValue: 12 },
  { label: 'Sing the troll to sleep', difficulty: 'easy' as const, stat: 'magic' as const, traitName: 'Tale of Tumble' },
];

// Pip is up. With stored, this turn's ideas are already written.
const seed = (stored = true) => {
  const id = `ideas-mcp-${++seq}`;
  const pipId = insertSession(id, pilot.namespaceId, `Troll Bridge ${seq}`);
  const turn: TurnResult = { narration: 'A troll blocks the bridge.', choices: stored ? IDEAS : [], imagePrompt: null, imageSuggested: false, lastAction: null, turnType: 'normal' };
  const turnId = turnHistoryRepository.insertTurnResultSync(id, turn, pipId);
  if (stored) {
    turnHistoryRepository.setIdeasMetaSync(turnId, 0, pipId, false);
  }
  return { id, pipId };
};
const getIdeas = (id: string, extra: Record<string, unknown> = {}, secret = pilot.secret) =>
  callTool(secret, 'get_ideas', { adventureId: id, expectedRevision: 0, ...extra });
const confirmIdea = (id: string, ideaId: number, requestId: string, extra: Record<string, unknown> = {}) =>
  callTool(pilot.secret, 'confirm_action', { adventureId: id, ideaId, expectedRevision: 0, requestId, ...extra });
const paidCallsToday = (): number => (getDb().prepare("SELECT COALESCE(SUM(count), 0) AS total FROM auth_rate_limits WHERE bucket LIKE 'mcp-paid:%'").get() as { total: number }).total;

beforeAll(() => {
  setMcpTestEnv(DB_PATH);
  initializeDatabase();
  pilot = createPilot('ideas@example.com');
  other = createPilot('ideas-other@example.com');
  const started = startMcpServer();
  server = started.server;
  callTool = makeCallTool(started.baseUrl);
});

beforeEach(() => {
  resetMcpRateLimits();
  resetIdeasStateForTests();
  vi.mocked(runAcceptedTurnAction).mockClear();
  generateIdeas.mockReset();
  generateIdeas.mockResolvedValue({ choices: IDEAS, degraded: false });
});

afterAll(() => {
  server?.close();
  fs.rmSync(DB_PATH, { force: true });
});

describe('get_ideas', () => {
  it('returns this turn\'s stored ideas with ids for free', async () => {
    const { id, pipId } = seed();
    const before = paidCallsToday();
    const res = await getIdeas(id);
    expect(isError(res)).toBe(false);
    const result = structured<Ideas>(res);
    expect(result).toMatchObject({ heroId: pipId, heroName: 'Pip', revision: 0 });
    expect(result.ideas).toEqual([
      { ideaId: expect.any(Number), text: 'Dance past the troll', stat: 'mischief', difficulty: 'normal', target: 12, riddleAnswer: false, trait: null },
      { ideaId: expect.any(Number), text: 'Sing the troll to sleep', stat: 'magic', difficulty: 'easy', target: null, riddleAnswer: false, trait: 'Tale of Tumble' },
    ]);
    expect(text(res)).toContain('let them pick');
    expect(text(res)).toContain('Sing the troll to sleep (uses Tale of Tumble) (');
    expect(text(res)).toContain('Dance past the troll (mischief');
    expect(paidCallsToday()).toBe(before);
    expect(generateIdeas).not.toHaveBeenCalled();
  });

  it('writes new ideas for one paid call, then serves them again for free', async () => {
    const { id } = seed(false);
    const before = paidCallsToday();
    const first = structured<Ideas>(await getIdeas(id));
    expect(first.ideas.map(idea => idea.text)).toEqual(['Dance past the troll', 'Sing the troll to sleep']);
    expect(paidCallsToday()).toBe(before + 1);
    const again = structured<Ideas>(await getIdeas(id));
    expect(again.ideas.map(idea => idea.ideaId)).toEqual(first.ideas.map(idea => idea.ideaId));
    expect(paidCallsToday()).toBe(before + 1);
    expect(generateIdeas).toHaveBeenCalledOnce();
  });

  it('refuses a stale revision, a running turn and another realm\'s adventure before charging', async () => {
    const { id } = seed(false);
    const before = paidCallsToday();
    expect(text(await getIdeas(id, { expectedRevision: 3 }))).toContain('(stale_revision)');
    expect(text(await getIdeas(id, {}, other.secret))).toContain('Adventure not found');
    operationRepository.accept({ sessionId: id, namespaceId: pilot.namespaceId, kind: 'action', requestId: `busy-ideas-${id}`, payloadHash: 'h' });
    expect(text(await getIdeas(id))).toContain('(operation_in_progress)');
    expect(paidCallsToday()).toBe(before);
  });
});

describe('confirm_action with an idea', () => {
  it('plays the picked idea as a suggested choice, and a replayed request id returns the same turn', async () => {
    const { id, pipId } = seed();
    const idea = structured<Ideas>(await getIdeas(id)).ideas[1];
    const res = await confirmIdea(id, idea.ideaId, 'idea-play-0001');
    expect(isError(res)).toBe(false);
    const { operation } = structured<{ operation: { id: string; kind: string } }>(res);
    expect(operation.kind).toBe('action');
    expect(runAcceptedTurnAction).toHaveBeenCalledTimes(1);
    const [, , , input] = vi.mocked(runAcceptedTurnAction).mock.calls[0];
    expect(input).toMatchObject({ action: 'Sing the troll to sleep', statUsed: 'magic', choiceId: idea.ideaId, characterId: pipId });

    const replay = await confirmIdea(id, idea.ideaId, 'idea-play-0001');
    expect(structured<{ operation: { id: string }; replayed: boolean }>(replay)).toMatchObject({ operation: { id: operation.id }, replayed: true });
    expect(runAcceptedTurnAction).toHaveBeenCalledTimes(1);
  });

  it('refuses an idea from an earlier turn', async () => {
    const { id, pipId } = seed();
    const old = structured<Ideas>(await getIdeas(id)).ideas[0];
    turnHistoryRepository.insertTurnResultSync(id, { narration: 'Pip crosses.', choices: [], imagePrompt: null, imageSuggested: false, lastAction: null, turnType: 'normal' }, pipId);
    const res = await confirmIdea(id, old.ideaId, 'idea-old-0001');
    expect(isError(res)).toBe(true);
    expect(text(res)).toContain('stale_choice');
    expect(runAcceptedTurnAction).not.toHaveBeenCalled();
  });

  it('needs exactly one of previewId and ideaId', async () => {
    const { id } = seed();
    expect(text(await callTool(pilot.secret, 'confirm_action', { adventureId: id, expectedRevision: 0, requestId: 'idea-none-0001' }))).toContain('(invalid_request)');
    expect(text(await confirmIdea(id, 1, 'idea-both-0001', { previewId: 'p-1' }))).toContain('(invalid_request)');
  });
});
