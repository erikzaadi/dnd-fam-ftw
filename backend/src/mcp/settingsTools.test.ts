import os from 'os';
import path from 'path';
import fs from 'fs';
import type { Server } from 'http';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getDb, initializeDatabase } from '../persistence/database.js';
import { operationRepository } from '../repositories/operationRepository.js';
import { sessionRepository } from '../repositories/sessionRepository.js';
import { ensureEveningObjective } from '../services/adventureObjectiveService.js';
import * as admission from './admission.js';
import { resetMcpRateLimits } from './auth.js';
import { createPilot, insertSession, makeCallTool, setMcpTestEnv, startMcpServer } from './testHarness.js';

vi.mock('../services/adventureObjectiveService.js', async importOriginal => ({
  ...await importOriginal<typeof import('../services/adventureObjectiveService.js')>(),
  ensureEveningObjective: vi.fn(async () => undefined),
}));

const DB_PATH = path.join(os.tmpdir(), `dnd-mcp-settings-test-${Date.now()}.sqlite`);

let server: Server;
let callTool: ReturnType<typeof makeCallTool>;
let pilotA: ReturnType<typeof createPilot>;
let pilotB: ReturnType<typeof createPilot>;
let seq = 0;

type Response = Awaited<ReturnType<typeof callTool>>;
const structured = <T>(response: Response): T => response.body?.result?.structuredContent as T;
const isError = (response: Response) => response.body?.result?.isError === true;
const text = (response: Response) => response.body?.result?.content?.[0]?.text ?? '';

// An active adventure with an objective, in the given format.
const newSession = (format: 'one_evening' | 'long_lived' = 'one_evening', objective: string | null = 'Cross the bridge') => {
  const id = `settings-${++seq}`;
  insertSession(id, pilotA.namespaceId, `Troll Bridge ${seq}`);
  getDb().prepare('UPDATE sessions SET adventure_format = ?, adventure_status = ?, adventure_objective = ? WHERE id = ?').run(format, 'active', objective, id);
  return id;
};
const settings = (id: string, args: Record<string, unknown>, secret = pilotA.secret) =>
  callTool(secret, 'manage_adventure', { adventureId: id, action: 'set_settings', requestId: `settings-${id}-${Math.random()}`, expectedRevision: 0, ...args });
const xpOf = async (id: string) => (await sessionRepository.getSession(id))!.party.map(hero => hero.xp ?? 0);

beforeAll(() => {
  setMcpTestEnv(DB_PATH);
  initializeDatabase();
  pilotA = createPilot('settings-a@example.com');
  pilotB = createPilot('settings-b@example.com');
  const started = startMcpServer();
  server = started.server;
  callTool = makeCallTool(started.baseUrl);
});

beforeEach(() => {
  resetMcpRateLimits();
  vi.restoreAllMocks();
  vi.mocked(ensureEveningObjective).mockClear();
});

afterAll(() => {
  server?.close();
  fs.rmSync(DB_PATH, { force: true });
});

describe('manage_adventure set_settings', () => {
  it('changes each setting, bumps the revision, and get_adventure shows them, for free', async () => {
    const id = newSession();
    const admit = vi.spyOn(admission, 'admitPaidCall');
    const before = structured<{ difficulty: string; pacing: string; narrationStyle: string; ideasEveryTurn: boolean }>(await callTool(pilotA.secret, 'get_adventure', { adventureId: id }));
    expect(before).toMatchObject({ difficulty: 'normal', pacing: 'balanced', narrationStyle: 'plain', ideasEveryTurn: false });

    const res = await settings(id, { difficulty: 'easy', pacing: 'fast', narrationStyle: 'grand', ideasEveryTurn: true });
    expect(isError(res)).toBe(false);
    expect(structured<{ revision: number }>(res).revision).toBe(1);
    expect(text(res)).toContain('difficulty easy, pacing fast, grand narration, ideas every turn on');
    const view = await callTool(pilotA.secret, 'get_adventure', { adventureId: id });
    expect(structured(view)).toMatchObject({ revision: 1, difficulty: 'easy', pacing: 'fast', narrationStyle: 'grand', ideasEveryTurn: true });
    expect(text(view)).toContain('Settings: one evening, easy difficulty, fast pacing, grand narration, ideas every turn on.');

    expect(structured<{ revision: number }>(await settings(id, { difficulty: 'hard', expectedRevision: 1 })).revision).toBe(2);
    expect((await sessionRepository.getSession(id))!.difficulty).toBe('hard');
    expect(admit).not.toHaveBeenCalled();
  });

  it('pays the XP of earlier riddle wins once on switching to long-lived', async () => {
    const id = newSession();
    const session = (await sessionRepository.getSession(id))!;
    sessionRepository.writeAdventureSync(id, { ...session.adventure!, storyXpAwards: [{ kind: 'riddle_solved', key: 'riddle-1', paid: false }] });
    expect(text(await settings(id, { format: 'long_lived' }))).toContain('Heroes earned XP');
    expect(await xpOf(id)).toEqual([15]);
    expect((await sessionRepository.getSession(id))!.adventure?.format).toBe('long_lived');

    // Away and back again pays nothing more.
    expect(isError(await settings(id, { format: 'one_evening', expectedRevision: 1 }))).toBe(false);
    expect(isError(await settings(id, { format: 'long_lived', expectedRevision: 2 }))).toBe(false);
    expect(await xpOf(id)).toEqual([15]);
  });

  it('counts one paid call when switching to one evening needs a new objective, and none when it has one', async () => {
    const admit = vi.spyOn(admission, 'admitPaidCall');
    const keeps = newSession('long_lived', 'Find the crown');
    expect(isError(await settings(keeps, { format: 'one_evening' }))).toBe(false);
    expect(admit).not.toHaveBeenCalled();
    expect(ensureEveningObjective).not.toHaveBeenCalled();

    const id = newSession('long_lived', null);
    admit.mockReturnValueOnce({ ok: false, code: 'limit_reached', message: 'Out of budget' });
    expect(text(await settings(id, { format: 'one_evening' }))).toContain('(limit_reached)');
    expect(sessionRepository.getRevision(id)).toBe(0);
    expect((await sessionRepository.getSession(id))!.adventure?.format).toBe('long_lived');

    admit.mockClear();
    expect(isError(await settings(id, { format: 'one_evening' }))).toBe(false);
    expect(admit).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(ensureEveningObjective).toHaveBeenCalledWith(id));
  });

  it('refuses a finished adventure\'s format, a stale revision, a running turn, no setting and another realm\'s adventure', async () => {
    const finished = newSession();
    getDb().prepare("UPDATE sessions SET adventure_status = 'completed' WHERE id = ?").run(finished);
    expect(text(await settings(finished, { format: 'long_lived' }))).toContain('(adventure_completed)');

    const id = newSession();
    expect(text(await settings(id, { difficulty: 'easy', expectedRevision: 4 }))).toContain('stale_revision');
    expect(text(await settings(id, {}))).toContain('(invalid_request)');
    expect(text(await settings(id, { difficulty: 'easy' }, pilotB.secret))).toContain('Adventure not found');
    operationRepository.accept({ sessionId: id, namespaceId: pilotA.namespaceId, kind: 'action', requestId: `busy-settings-${id}`, payloadHash: 'h' });
    expect(text(await settings(id, { difficulty: 'easy' }))).toContain('operation_in_progress');
    expect((await sessionRepository.getSession(id))!.difficulty).toBe('normal');
  });
});
