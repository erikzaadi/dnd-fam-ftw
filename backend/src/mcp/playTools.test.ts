import os from 'os';
import path from 'path';
import fs from 'fs';
import type { Server } from 'http';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as admission from './admission.js';
import { sessionRepository } from '../repositories/sessionRepository.js';
import { acceptSessionOperation } from '../services/sessionOperationService.js';
import { ImageService } from '../services/imageService.js';
import { getDb, initializeDatabase } from '../persistence/database.js';
import { operationRepository } from '../repositories/operationRepository.js';
import { turnHistoryRepository } from '../repositories/turnHistoryRepository.js';
import { autoConfirmRepository } from '../repositories/autoConfirmRepository.js';
import { accessTokenService } from '../services/accessTokenService.js';
import { runAcceptedTurnAction } from '../services/turnSubmissionService.js';
import { previewFreeAction } from '../services/statSuggestionService.js';
import { resetMcpRateLimits } from './auth.js';
import { clearPreviewDedupForTests } from './previewDedup.js';
import { setUndoWindowMsForTests } from './playTools.js';
import { createPilot, insertSession, makeCallTool, setMcpTestEnv, startMcpServer } from './testHarness.js';

vi.mock('../services/heroAppearanceService.js', () => ({ ensureHeroAppearance: (hero: unknown) => hero }));
vi.mock('../services/sessionPreviewService.js', () => ({ triggerPreviewRegen: vi.fn() }));

vi.mock('../services/statSuggestionService.js', async importOriginal => ({
  ...await importOriginal<typeof import('../services/statSuggestionService.js')>(),
  previewFreeAction: vi.fn(async () => ({ stat: 'mischief', interpretedAction: 'Pip throws a knife at the hidden lever' })),
}));

vi.mock('../services/turnSubmissionService.js', () => ({ runAcceptedTurnAction: vi.fn() }));

const DB_PATH = path.join(os.tmpdir(), `dnd-mcp-play-test-${Date.now()}.sqlite`);

let server: Server;
let callTool: ReturnType<typeof makeCallTool>;
let baseUrl: string;
let pilotA: ReturnType<typeof createPilot>;
let pilotB: ReturnType<typeof createPilot>;
let sharedRealmSecretB: string;
let readOnly: ReturnType<typeof createPilot>;
let seq = 0;

const newSession = () => {
  const id = `play-${++seq}`;
  insertSession(id, pilotA.namespaceId, `Goblin Throne ${seq}`);
  return id;
};

const structured = <T>(response: Awaited<ReturnType<typeof callTool>>): T => response.body?.result?.structuredContent as T;
const isError = (response: Awaited<ReturnType<typeof callTool>>) => response.body?.result?.isError === true;
const errorText = (response: Awaited<ReturnType<typeof callTool>>) => response.body?.result?.content?.[0]?.text ?? '';

const preview = async (sessionId: string, extra: Record<string, unknown> = {}) =>
  callTool(pilotA.secret, 'preview_action', { adventureId: sessionId, expectedRevision: 0, action: 'I throw a knife at the lever', ...extra });

beforeAll(() => {
  setMcpTestEnv(DB_PATH);
  initializeDatabase();
  pilotA = createPilot('play-a@example.com');
  pilotB = createPilot('play-b@example.com');
  readOnly = createPilot('play-read@example.com', []);
  // pilotB also plays in pilotA's realm, with a token for that realm.
  getDb().prepare('INSERT INTO user_namespaces (user_id, namespace_id) VALUES (?, ?)').run(pilotB.userId, pilotA.namespaceId);
  const shared = accessTokenService.create({ userId: pilotB.userId, namespaceId: pilotA.namespaceId, label: 'shared realm', scopes: ['adventures:play'] });
  if (!shared.ok) {
    throw new Error(`could not mint shared-realm token: ${shared.error}`);
  }
  sharedRealmSecretB = shared.secret;
  const started = startMcpServer();
  server = started.server;
  baseUrl = started.baseUrl;
  callTool = makeCallTool(started.baseUrl);
});

beforeEach(() => {
  resetMcpRateLimits();
  clearPreviewDedupForTests();
  vi.mocked(runAcceptedTurnAction).mockClear();
  vi.mocked(previewFreeAction).mockClear();
  setUndoWindowMsForTests(null);
});

afterAll(() => {
  server?.close();
  fs.rmSync(DB_PATH, { force: true });
});

describe('preview_action', () => {
  it('returns the server interpretation and a preview id', async () => {
    const sessionId = newSession();
    const res = await preview(sessionId);
    const view = structured<{ outcome: string; previewId: string; interpretedAction: string; stat: string; heroName: string; autoConfirmEligible: boolean }>(res);
    expect(view).toMatchObject({ outcome: 'preview', interpretedAction: 'Pip throws a knife at the hidden lever', stat: 'mischief', heroName: 'Pip', autoConfirmEligible: true });
    expect(view.previewId).toBeTruthy();
    // Voice hosts have no Esc key: the text leaves the way to stop to the client (#482).
    expect(errorText(res)).toContain('how to stop it in this app');
    // Once per conversation, not before every roll (#497).
    expect(errorText(res)).toContain('first clean action in this conversation');
    expect(errorText(res)).not.toMatch(/press esc/i);
  });

  it('needs the play scope', async () => {
    const res = await callTool(readOnly.secret, 'preview_action', { adventureId: newSession(), expectedRevision: 0, action: 'x' });
    expect(isError(res)).toBe(true);
    expect(previewFreeAction).not.toHaveBeenCalled();
  });

  it('refuses a stale revision without calling the model', async () => {
    const res = await preview(newSession(), { expectedRevision: 5 });
    expect(isError(res)).toBe(true);
    expect(errorText(res)).toContain('stale_revision');
    expect(previewFreeAction).not.toHaveBeenCalled();
  });

  it('pays once for a retried preview with the same request id', async () => {
    const sessionId = newSession();
    const first = structured<{ previewId: string }>(await preview(sessionId, { requestId: 'preview-req-1' }));
    const second = structured<{ previewId: string }>(await preview(sessionId, { requestId: 'preview-req-1' }));
    expect(second.previewId).toBe(first.previewId);
    expect(previewFreeAction).toHaveBeenCalledTimes(1);
    const conflict = await preview(sessionId, { requestId: 'preview-req-1', action: 'Something else' });
    expect(errorText(conflict)).toContain('request_id_conflict');
  });
});

describe('undo window', () => {
  it('marks clean previews eligible by default, unless the player chose to be asked', async () => {
    const sessionId = newSession();
    expect(structured<{ autoConfirmEligible: boolean }>(await preview(sessionId)).autoConfirmEligible).toBe(true);
    expect(structured<{ autoConfirmSafe: boolean }>(await callTool(pilotA.secret, 'get_adventure', { adventureId: sessionId })).autoConfirmSafe).toBe(true);

    const clarified = await preview(sessionId, { clarifications: [{ question: 'Which lever?', answer: 'The rusty one' }] });
    expect(structured<{ autoConfirmEligible: boolean }>(clarified).autoConfirmEligible).toBe(false);

    autoConfirmRepository.set(pilotA.userId, sessionId, false, Date.now());
    expect(structured<{ autoConfirmEligible: boolean }>(await preview(sessionId)).autoConfirmEligible).toBe(false);
    expect(structured<{ autoConfirmSafe: boolean }>(await callTool(pilotA.secret, 'get_adventure', { adventureId: sessionId })).autoConfirmSafe).toBe(false);
  });

  it('is per player: one player asking first does not change another', async () => {
    const sessionId = newSession();
    autoConfirmRepository.set(pilotA.userId, sessionId, false, Date.now());
    const other = await callTool(sharedRealmSecretB, 'preview_action', { adventureId: sessionId, expectedRevision: 0, action: 'I throw a knife at the lever' });
    expect(structured<{ autoConfirmEligible: boolean }>(other).autoConfirmEligible).toBe(true);
  });

  it('sends an eligible preview after the window', async () => {
    setUndoWindowMsForTests(50);
    const sessionId = newSession();
    const { previewId } = structured<{ previewId: string }>(await preview(sessionId));
    const res = await callTool(pilotA.secret, 'confirm_action', { adventureId: sessionId, previewId, expectedRevision: 0, requestId: 'undo-send-0001', undoWindow: true });
    expect(structured<{ operation: { status: string } }>(res).operation.status).toBe('accepted');
    expect(runAcceptedTurnAction).toHaveBeenCalledTimes(1);
  });

  it('refuses the window for a preview that needs the player', async () => {
    const sessionId = newSession();
    autoConfirmRepository.set(pilotA.userId, sessionId, false, Date.now());
    const { previewId } = structured<{ previewId: string }>(await preview(sessionId));
    const res = await callTool(pilotA.secret, 'confirm_action', { adventureId: sessionId, previewId, expectedRevision: 0, requestId: 'undo-refuse-0001', undoWindow: true });
    expect(errorText(res)).toContain('needs_player_ok');
    expect(runAcceptedTurnAction).not.toHaveBeenCalled();
  });

  it('sends nothing when the player interrupts during the window', async () => {
    setUndoWindowMsForTests(400);
    const sessionId = newSession();
    const { previewId } = structured<{ previewId: string }>(await preview(sessionId));
    const controller = new AbortController();
    const call = fetch(`${baseUrl}/mcp`, {
      method: 'POST',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${pilotA.secret}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'confirm_action', arguments: { adventureId: sessionId, previewId, expectedRevision: 0, requestId: 'undo-stop-0001', undoWindow: true } } }),
    }).catch(() => null);
    await new Promise(resolve => setTimeout(resolve, 100));
    controller.abort();
    await call;
    await new Promise(resolve => setTimeout(resolve, 500));
    expect(operationRepository.getByRequestId(sessionId, 'undo-stop-0001')).toBeNull();
    expect(runAcceptedTurnAction).not.toHaveBeenCalled();
  });
});

describe('confirm_action', () => {
  it('accepts a preview once and replays the same request id', async () => {
    const sessionId = newSession();
    const { previewId } = structured<{ previewId: string }>(await preview(sessionId));
    const args = { adventureId: sessionId, previewId, expectedRevision: 0, requestId: 'confirm-req-1' };
    const first = structured<{ operation: { id: string; status: string }; replayed: boolean }>(await callTool(pilotA.secret, 'confirm_action', args));
    expect(first.operation.status).toBe('accepted');
    expect(first.replayed).toBe(false);
    expect(runAcceptedTurnAction).toHaveBeenCalledTimes(1);
    expect(vi.mocked(runAcceptedTurnAction).mock.calls[0][3]).toMatchObject({ previewId, statUsed: 'mischief' });

    const replay = structured<{ operation: { id: string }; replayed: boolean }>(await callTool(pilotA.secret, 'confirm_action', args));
    expect(replay).toMatchObject({ operation: { id: first.operation.id }, replayed: true });
    expect(runAcceptedTurnAction).toHaveBeenCalledTimes(1);
  });

  it('accepts only one of many concurrent confirmations', async () => {
    const sessionId = newSession();
    const { previewId } = structured<{ previewId: string }>(await preview(sessionId));
    const responses = await Promise.all(Array.from({ length: 20 }, () =>
      callTool(pilotA.secret, 'confirm_action', { adventureId: sessionId, previewId, expectedRevision: 0, requestId: 'confirm-race-1' })));
    const ids = new Set(responses.filter(r => !isError(r)).map(r => structured<{ operation: { id: string } }>(r).operation.id));
    expect(ids.size).toBe(1);
    expect(runAcceptedTurnAction).toHaveBeenCalledTimes(1);
  });

  it('refuses a preview made by another token, even in a shared realm', async () => {
    const sessionId = newSession();
    const { previewId } = structured<{ previewId: string }>(await preview(sessionId));
    const res = await callTool(sharedRealmSecretB, 'confirm_action', { adventureId: sessionId, previewId, expectedRevision: 0, requestId: 'confirm-other-1' });
    expect(errorText(res)).toContain('stale_preview');
    expect(runAcceptedTurnAction).not.toHaveBeenCalled();
  });

  // Characterization (architecture-deepening plan 5).
  it('replays after the story moved on, without the undo wait', async () => {
    setUndoWindowMsForTests(5_000);
    const sessionId = newSession();
    const { previewId } = structured<{ previewId: string }>(await preview(sessionId));
    const args = { adventureId: sessionId, previewId, expectedRevision: 0, requestId: 'confirm-moved-1' };
    const first = structured<{ operation: { id: string } }>(await callTool(pilotA.secret, 'confirm_action', args));
    getDb().prepare('UPDATE sessions SET revision = revision + 1 WHERE id = ?').run(sessionId);

    const startedAt = Date.now();
    const replay = structured<{ operation: { id: string }; replayed: boolean }>(await callTool(pilotA.secret, 'confirm_action', { ...args, undoWindow: true }));
    expect(Date.now() - startedAt).toBeLessThan(2_000);
    expect(replay).toMatchObject({ operation: { id: first.operation.id }, replayed: true });
    expect(runAcceptedTurnAction).toHaveBeenCalledTimes(1);
  });

  it('treats a reused request id with another preview or another token as a conflict', async () => {
    const sessionId = newSession();
    const { previewId } = structured<{ previewId: string }>(await preview(sessionId));
    await callTool(pilotA.secret, 'confirm_action', { adventureId: sessionId, previewId, expectedRevision: 0, requestId: 'confirm-conflict-1' });

    const otherPreview = await callTool(pilotA.secret, 'confirm_action', { adventureId: sessionId, previewId: 'another-preview', expectedRevision: 0, requestId: 'confirm-conflict-1' });
    expect(errorText(otherPreview)).toContain('request_id_conflict');
    const otherToken = await callTool(sharedRealmSecretB, 'confirm_action', { adventureId: sessionId, previewId, expectedRevision: 0, requestId: 'confirm-conflict-1' });
    expect(errorText(otherToken)).toContain('request_id_conflict');
    expect(runAcceptedTurnAction).toHaveBeenCalledTimes(1);
  });

  it('refuses at acceptance when the story moves on during the undo window', async () => {
    setUndoWindowMsForTests(300);
    const sessionId = newSession();
    const { previewId } = structured<{ previewId: string }>(await preview(sessionId));
    const call = callTool(pilotA.secret, 'confirm_action', { adventureId: sessionId, previewId, expectedRevision: 0, requestId: 'confirm-window-1', undoWindow: true });
    await new Promise(resolve => setTimeout(resolve, 100));
    getDb().prepare('UPDATE sessions SET revision = revision + 1 WHERE id = ?').run(sessionId);
    const res = await call;
    expect(isError(res)).toBe(true);
    expect(errorText(res)).toContain('stale_revision');
    expect(runAcceptedTurnAction).not.toHaveBeenCalled();
  });

  it('refuses an unknown preview', async () => {
    const res = await callTool(pilotA.secret, 'confirm_action', { adventureId: newSession(), previewId: 'nope', expectedRevision: 0, requestId: 'confirm-unknown-1' });
    expect(errorText(res)).toContain('stale_preview');
  });
});

describe('giving an item', () => {
  afterEach(() => {
    delete process.env.TEST_AI_MOCK;
    vi.mocked(runAcceptedTurnAction).mockReset();
  });

  it('previews and confirms a gift from the hero who is up, and refuses one from another hero', async () => {
    process.env.TEST_AI_MOCK = 'true';
    const actual = await vi.importActual<typeof import('../services/turnSubmissionService.js')>('../services/turnSubmissionService.js');
    vi.mocked(runAcceptedTurnAction).mockImplementation(actual.runAcceptedTurnAction);
    const sessionId = newSession();
    const pip = `${sessionId}-hero`;
    const zara = `${sessionId}-zara`;
    getDb().prepare('INSERT INTO characters (id, sessionId, name, class, species, quirk, hp, max_hp, might, magic, mischief, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(zara, sessionId, 'Zara', 'Ranger', 'Elf', 'Whistles', 9, 10, 2, 2, 2, 'active');
    const session = (await sessionRepository.getSession(sessionId))!;
    session.party[0].inventory = [{ id: 'rope', name: 'Rope', description: 'Ten metres', transferable: true }];
    await sessionRepository.updateSession(sessionId, session);
    const { revision } = (await sessionRepository.getSession(sessionId))!;
    const give = (ownerHeroId: string, targetHeroId: string) => preview(sessionId, {
      expectedRevision: revision, action: 'I hand over the rope', item: { use: 'give_item', itemId: 'rope', ownerHeroId, targetHeroId },
    });

    expect(errorText(await give(zara, pip))).toContain('not_your_turn');
    const { previewId } = structured<{ previewId: string }>(await give(pip, zara));
    await callTool(pilotA.secret, 'confirm_action', { adventureId: sessionId, previewId, expectedRevision: revision, requestId: 'confirm-give-1' });
    await vi.waitFor(async () => {
      const done = await callTool(pilotA.secret, 'get_operation', { adventureId: sessionId, requestId: 'confirm-give-1', waitSeconds: 0 });
      expect(structured<{ done: boolean }>(done).done).toBe(true);
    }, { timeout: 5_000 });

    const view = structured<{ activeHeroId: string; party: { id: string; inventory: { name: string }[] }[] }>(
      await callTool(pilotA.secret, 'get_adventure', { adventureId: sessionId }));
    expect(view.party.find(hero => hero.id === zara)?.inventory).toEqual([expect.objectContaining({ name: 'Rope' })]);
    expect(view.party.find(hero => hero.id === pip)?.inventory).toEqual([]);
    expect(view.activeHeroId).toBe(zara);
  });
});

describe('get_operation', () => {
  it('reports a pending operation, then the committed turns', async () => {
    const sessionId = newSession();
    const { previewId } = structured<{ previewId: string }>(await preview(sessionId));
    const { operation } = structured<{ operation: { id: string } }>(await callTool(pilotA.secret, 'confirm_action', { adventureId: sessionId, previewId, expectedRevision: 0, requestId: 'confirm-op-1' }));

    const pending = structured<{ done: boolean; retryAfterSeconds: number | null }>(await callTool(pilotA.secret, 'get_operation', { adventureId: sessionId, operationId: operation.id, waitSeconds: 0 }));
    expect(pending).toMatchObject({ done: false, partyHealth: null, retryAfterSeconds: 3 });

    const turnId = turnHistoryRepository.insertTurnResultSync(sessionId, {
      narration: 'The cage slams down on the Goblin King!',
      choices: [],
      imagePrompt: null,
      imageSuggested: false,
      lastAction: { actionAttempt: 'Pip throws a knife at the lever', actionResult: { success: true, roll: 17, statUsed: 'mischief', difficultyTarget: 12 } },
    }, `${sessionId}-hero`, operation.id);
    getDb().prepare('UPDATE characters SET hp = hp - 3 WHERE sessionId = ?').run(sessionId);
    operationRepository.completeSync(operation.id, turnId, 1);

    const byRequest = structured<{ done: boolean; turns: { narration: string; action: { success: boolean } }[] }>(
      await callTool(pilotA.secret, 'get_operation', { adventureId: sessionId, requestId: 'confirm-op-1', waitSeconds: 0 }));
    expect(byRequest).toMatchObject({ done: true, partyHealth: [
      { name: 'Pip', hp: 5, maxHp: 10, status: 'active', isAi: false, isActive: true },
    ] });
    expect(byRequest.turns).toEqual([expect.objectContaining({ narration: 'The cage slams down on the Goblin King!', action: expect.objectContaining({ success: true }) })]);
  });

  it('returns the turns committed so far, or only the newer ones, while the operation runs', async () => {
    const sessionId = newSession();
    const { previewId } = structured<{ previewId: string }>(await preview(sessionId));
    const { operation } = structured<{ operation: { id: string } }>(await callTool(pilotA.secret, 'confirm_action', { adventureId: sessionId, previewId, expectedRevision: 0, requestId: 'confirm-op-partial' }));
    const commit = (narration: string) => turnHistoryRepository.insertTurnResultSync(sessionId, {
      narration, choices: [], imagePrompt: null, imageSuggested: false, lastAction: null,
    }, `${sessionId}-hero`, operation.id);
    const read = (args: Record<string, unknown>) => callTool(pilotA.secret, 'get_operation', { adventureId: sessionId, operationId: operation.id, waitSeconds: 0, ...args });
    type View = { done: boolean; turns: { narration: string; heroName: string }[]; partyHealth: unknown; nextHero: unknown; message: string | null };
    const first = commit('First.');
    const second = commit('Second.');

    const running = structured<View>(await read({}));
    expect(running).toMatchObject({ done: false, partyHealth: null, nextHero: null, turns: [{ narration: 'First.', heroName: 'Pip' }, { narration: 'Second.' }] });
    expect(running.message).toContain('again until it is done, then tell every turn');
    expect(running.message).not.toContain('afterTurnId');

    // A new turn ends the wait at once.
    const startedAt = Date.now();
    const newer = await read({ afterTurnId: first, waitSeconds: 20 });
    expect(Date.now() - startedAt).toBeLessThan(5000);
    expect(structured<View>(newer).turns.map(turn => turn.narration)).toEqual(['Second.']);
    expect(newer.body?.result?.content?.[0]?.text).not.toContain('ask what they do next');
    expect(structured<View>(await read({ afterTurnId: second })).turns).toEqual([]);

    operationRepository.completeSync(operation.id, second, 1);
    expect(structured<View>(await read({ afterTurnId: second }))).toMatchObject({ done: true, turns: [], nextHero: { name: 'Pip', isAi: false } });
  });

  it('tells the host a lost write never arrived', async () => {
    const res = await callTool(pilotA.secret, 'get_operation', { adventureId: newSession(), requestId: 'never-sent-1', waitSeconds: 0 });
    expect(errorText(res)).toContain('safe to send it again');
  });
});

describe('edit_hero', () => {
  afterEach(() => vi.restoreAllMocks());

  const edit = (id: string, fields: Record<string, unknown>, secret = pilotA.secret) =>
    callTool(secret, 'edit_hero', { adventureId: id, heroId: id + '-hero', expectedRevision: 0, ...fields });

  it('updates only requested fields, preserves progress and uses initials without spending', async () => {
    const id = newSession();
    const heroId = id + '-hero';
    const traits = [{ name: 'Swift', description: 'Moves quickly' }];
    getDb().prepare('UPDATE characters SET traits = ?, level = 2, xp = 100 WHERE id = ?').run(JSON.stringify(traits), heroId);
    getDb().prepare('INSERT INTO inventory (characterId, itemId, name, description) VALUES (?, ?, ?, ?)').run(heroId, 'key', 'Key', 'Brass');
    getDb().prepare("UPDATE sessions SET adventure_format = 'long_lived' WHERE id = ?").run(id);
    const before = (await sessionRepository.getSession(id))!.party[0];
    const admit = vi.spyOn(admission, 'admitPaidCall');
    const result = await edit(id, { name: 'Pippa', gender: 'female' });
    expect(structured(result)).toMatchObject({ revision: 1, repainting: false, hero: { name: 'Pippa', gender: 'female', class: 'Bard', level: 2, xp: 100, traits } });
    const saved = (await sessionRepository.getSession(id))!.party[0];
    expect(saved).toMatchObject({
      hp: 8, traits, xp: 100, level: before.level, inventory: before.inventory,
      avatarUrl: ImageService.generateInitialsSvg('Pippa', id) });
    expect(structured(await callTool(pilotA.secret, 'get_adventure', { adventureId: id }))).toMatchObject({ party: [{ gender: 'female' }] });
    expect(admit).not.toHaveBeenCalled();
  });

  it('requires an editable field, valid stats, play scope and an owned hero', async () => {
    const id = newSession();
    expect(errorText(await edit(id, {}))).toContain('invalid_request');
    expect(isError(await edit(id, { stats: { might: 6, magic: 1, mischief: 2 } }))).toBe(true);
    expect(isError(await edit(id, { name: 'Pippa', hp: 99 }))).toBe(true);
    expect(errorText(await edit(id, { name: 'Pippa' }, readOnly.secret))).toContain('forbidden');
    expect(errorText(await edit(id, { name: 'Pippa' }, pilotB.secret))).toContain('not_found');
    expect(errorText(await edit(id, { name: 'Pippa', heroId: 'missing' }))).toContain('not_found');
    expect(sessionRepository.getRevision(id)).toBe(0);
  });

  it('keeps a family hero and switches players and roles without repainting', async () => {
    const id = newSession();
    getDb().prepare("UPDATE sessions SET image_policy = 'automatic' WHERE id = ?").run(id);
    const admit = vi.spyOn(admission, 'admitPaidCall');
    expect(errorText(await edit(id, { playedBy: 'ai' }))).toContain('needs_family_hero');
    expect(errorText(await edit(id, { aiRole: 'tank' }))).toContain('invalid_request');
    getDb().prepare('INSERT INTO characters (id, sessionId, name, class, species, quirk) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id + '-second', id, 'Zara', 'Wizard', 'Elf', 'Sings');
    expect(structured(await edit(id, { playedBy: 'ai', aiRole: 'tank' }))).toMatchObject({
      revision: 1, repainting: false, hero: { playedBy: 'ai', aiRole: 'tank' },
    });
    expect(structured(await edit(id, { expectedRevision: 1, aiRole: 'healer' }))).toMatchObject({
      revision: 2, hero: { aiRole: 'healer' },
    });
    expect(structured(await edit(id, { expectedRevision: 2, playedBy: 'family' }))).toMatchObject({
      revision: 3, hero: { playedBy: 'family', aiRole: null },
    });
    expect(admit).not.toHaveBeenCalled();
  });

  it('sets and clears a pronunciation hint without repainting', async () => {
    const id = newSession();
    getDb().prepare("UPDATE sessions SET image_policy = 'automatic', savingsMode = 0 WHERE id = ?").run(id);
    const admit = vi.spyOn(admission, 'admitPaidCall');
    const read = () => callTool(pilotA.secret, 'get_adventure', { adventureId: id });
    expect(structured(await read())).toMatchObject({ party: [{ pronunciation: null }] });
    expect(errorText(await read())).not.toContain('(say "');

    expect(structured(await edit(id, { pronunciation: ' PEEP ' }))).toMatchObject({ revision: 1, repainting: false, hero: { name: 'Pip', pronunciation: 'PEEP' } });
    expect(structured(await read())).toMatchObject({ party: [{ name: 'Pip', pronunciation: 'PEEP' }] });
    expect(errorText(await read())).toContain('- Pip (say "PEEP")');

    expect(structured(await edit(id, { expectedRevision: 1, pronunciation: '' }))).toMatchObject({ revision: 2, repainting: false, hero: { pronunciation: null } });
    expect((await sessionRepository.getSession(id))!.party[0].pronunciation).toBeUndefined();
    expect(admit).not.toHaveBeenCalled();
  });

  it('checks stale and busy adventures before charging', async () => {
    const id = newSession();
    getDb().prepare("UPDATE sessions SET image_policy = 'automatic' WHERE id = ?").run(id);
    const admit = vi.spyOn(admission, 'admitPaidCall');
    expect(errorText(await edit(id, { name: 'Pip', expectedRevision: 1 }))).toContain('stale_revision');
    expect(errorText(await edit(id, { name: 'Pippa', expectedRevision: 1 }))).toContain('stale_revision');
    acceptSessionOperation({ sessionId: id, namespaceId: pilotA.namespaceId, kind: 'action', requestId: 'edit-busy', payload: {} });
    expect(errorText(await edit(id, { name: 'Pippa' }))).toContain('operation_in_progress');
    expect(admit).not.toHaveBeenCalled();
  });

  it('skips unchanged saves, refuses over-budget changes and admits one automatic portrait', async () => {
    const id = newSession();
    getDb().prepare("UPDATE sessions SET image_policy = 'automatic' WHERE id = ?").run(id);
    const admit = vi.spyOn(admission, 'admitPaidCall');
    const paint = vi.spyOn(ImageService, 'generateAvatar').mockResolvedValue({ url: '/pip', prompt: '', storageKey: '', storageProvider: 'local' });
    expect(structured(await edit(id, { name: 'Pip' }))).toMatchObject({ revision: 0, repainting: false });
    expect(admit).not.toHaveBeenCalled();
    admit.mockReturnValueOnce({ ok: false, code: 'picture_limit', message: 'No pictures left' });
    expect(errorText(await edit(id, { quirk: 'Whistles' }))).toContain('picture_limit');
    expect((await sessionRepository.getSession(id))!.party[0].quirk).toBe('Hums constantly');
    expect(sessionRepository.getRevision(id)).toBe(0);
    expect(paint).not.toHaveBeenCalled();
    admit.mockClear();
    expect(structured(await edit(id, { quirk: 'Whistles' }))).toMatchObject({ revision: 1, repainting: true });
    expect(admit).toHaveBeenCalledOnce();
    expect(admit).toHaveBeenCalledWith(expect.anything(), expect.any(Number), 'assistant_image');
    expect(paint).toHaveBeenCalledOnce();
  });
});
