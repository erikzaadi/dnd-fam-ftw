import os from 'os';
import path from 'path';
import fs from 'fs';
import type { Server } from 'http';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { getDb, initializeDatabase } from '../persistence/database.js';
import { operationRepository } from '../repositories/operationRepository.js';
import { turnHistoryRepository } from '../repositories/turnHistoryRepository.js';
import { resetMcpRateLimits } from './auth.js';
import { createPilot, insertSession, makeCallTool, setMcpTestEnv, startMcpServer } from './testHarness.js';

const DB_PATH = path.join(os.tmpdir(), `dnd-mcp-hero-test-${Date.now()}.sqlite`);

let server: Server;
let callTool: ReturnType<typeof makeCallTool>;
let pilotA: ReturnType<typeof createPilot>;
let pilotB: ReturnType<typeof createPilot>;
let seq = 0;

const OFFER = {
  level: 3,
  options: [
    { name: 'Loud Lute', description: 'Songs that sting.', level: 3, effect: { kind: 'school_damage', school: 'fire', bonus: 1 } },
    { name: 'Patch Up', description: 'Tends scrapes.', level: 3, support: true, effect: { kind: 'support', support: 'heal', target: 'ally', amount: 1 } },
  ],
};

// A hero at level 3 with one earlier trait and, unless told otherwise, a trait offer waiting.
const newSession = (format: 'long_lived' | 'one_evening' = 'long_lived', offer: object | null = OFFER) => {
  const id = `hero-${++seq}`;
  const heroId = insertSession(id, pilotA.namespaceId, `Troll Bridge ${seq}`);
  getDb().prepare('UPDATE sessions SET adventure_format = ? WHERE id = ?').run(format, id);
  getDb().prepare('UPDATE characters SET level = 3, xp = 120, traits = ?, trait_offer = ? WHERE id = ?').run(
    JSON.stringify([{ name: 'Quick Feet', description: 'First to dash.', level: 1, effect: { kind: 'story_perk' } }]),
    offer ? JSON.stringify(offer) : null,
    heroId,
  );
  return { id, heroId };
};

type Hero = { level: number | null; xp: number | null; traits: { name: string; description: string; support: boolean }[] | null; traitOffer: { level: number; options: { name: string }[] } | null };
type Response = Awaited<ReturnType<typeof callTool>>;
const structured = <T>(response: Response): T => response.body?.result?.structuredContent as T;
const isError = (response: Response) => response.body?.result?.isError === true;
const text = (response: Response) => response.body?.result?.content?.[0]?.text ?? '';
const readHero = async (id: string) => structured<{ party: Hero[] }>(await callTool(pilotA.secret, 'get_adventure', { adventureId: id })).party[0];
const pick = (id: string, heroId: string, traitName = 'Patch Up', extra: Record<string, unknown> = {}) =>
  callTool(pilotA.secret, 'pick_trait', { adventureId: id, heroId, traitName, expectedRevision: 0, ...extra });

beforeAll(() => {
  setMcpTestEnv(DB_PATH);
  initializeDatabase();
  pilotA = createPilot('hero-a@example.com');
  pilotB = createPilot('hero-b@example.com');
  const started = startMcpServer();
  server = started.server;
  callTool = makeCallTool(started.baseUrl);
});

beforeEach(() => {
  resetMcpRateLimits();
});

afterAll(() => {
  server?.close();
  fs.rmSync(DB_PATH, { force: true });
});

describe('get_adventure hero progress', () => {
  it('shows level, XP, traits and a waiting offer in a long-lived adventure, without effect details', async () => {
    const { id } = newSession();
    const res = await callTool(pilotA.secret, 'get_adventure', { adventureId: id });
    const hero = structured<{ party: Hero[] }>(res).party[0];
    expect(hero).toMatchObject({
      level: 3,
      xp: 120,
      traits: [{ name: 'Quick Feet', description: 'First to dash.', support: false }],
      traitOffer: { level: 3, options: [{ name: 'Loud Lute', description: 'Songs that sting.', support: false }, { name: 'Patch Up', description: 'Tends scrapes.', support: true }] },
    });
    expect(JSON.stringify([hero.traits, hero.traitOffer])).not.toMatch(/effect|school_damage|bonus/);
    expect(text(res)).toContain('Pip reached level 3 and can pick a trait');
  });

  it('shows no progress in a one-evening adventure', async () => {
    const { id } = newSession('one_evening');
    const res = await callTool(pilotA.secret, 'get_adventure', { adventureId: id });
    expect(structured<{ party: Hero[] }>(res).party[0]).toMatchObject({ level: null, xp: null, traits: null, traitOffer: null });
    expect(text(res)).not.toContain('pick a trait');
  });
});

describe('pick_trait', () => {
  it('stores the picked trait and clears the offer', async () => {
    const { id, heroId } = newSession();
    const res = await pick(id, heroId);
    expect(isError(res)).toBe(false);
    expect(structured(res)).toEqual({ heroId, trait: { name: 'Patch Up', description: 'Tends scrapes.', support: true }, revision: 1 });
    const hero = await readHero(id);
    expect(hero.traits?.map(trait => trait.name)).toEqual(['Quick Feet', 'Patch Up']);
    expect(hero.traitOffer).toBeNull();
  });

  it('refuses outside long-lived adventures', async () => {
    const { id, heroId } = newSession('one_evening');
    expect(text(await pick(id, heroId))).toContain('not_long_lived');
  });

  it('refuses a trait that was not offered', async () => {
    const { id, heroId } = newSession();
    expect(text(await pick(id, heroId, 'Dragon Breath'))).toContain('trait_not_offered');
  });

  it('refuses when no offer is waiting', async () => {
    const { id, heroId } = newSession('long_lived', null);
    expect(text(await pick(id, heroId))).toContain('no_trait_offer');
  });

  it('refuses an unknown hero', async () => {
    const { id } = newSession();
    expect(text(await pick(id, 'nobody'))).toContain('not_found');
  });

  it('does not find another realm\'s adventure', async () => {
    const { id, heroId } = newSession();
    const res = await callTool(pilotB.secret, 'pick_trait', { adventureId: id, heroId, traitName: 'Patch Up', expectedRevision: 0 });
    expect(text(res)).toContain('Adventure not found');
    expect((await readHero(id)).traitOffer).not.toBeNull();
  });

  it('refuses while a turn is running', async () => {
    const { id, heroId } = newSession();
    operationRepository.accept({ sessionId: id, namespaceId: pilotA.namespaceId, kind: 'action', requestId: `busy-${id}`, payloadHash: 'h' });
    expect(text(await pick(id, heroId))).toContain('operation_in_progress');
    expect((await readHero(id)).traitOffer).not.toBeNull();
  });

  it('refuses a stale revision', async () => {
    const { id, heroId } = newSession();
    expect(isError(await pick(id, heroId, 'Patch Up', { expectedRevision: 5 }))).toBe(true);
    expect((await readHero(id)).traitOffer).not.toBeNull();
  });
});

describe('get_operation trait notes', () => {
  it('says when a committed turn leaves a hero with an offer', async () => {
    const { id, heroId } = newSession();
    const accepted = operationRepository.accept({ sessionId: id, namespaceId: pilotA.namespaceId, kind: 'action', requestId: `turn-${id}`, payloadHash: 'h' });
    if (accepted.type !== 'accepted') {
      throw new Error('operation not accepted');
    }
    const turnId = turnHistoryRepository.insertTurnResultSync(id, { narration: 'Pip feels stronger.', choices: [], imagePrompt: null, imageSuggested: false }, heroId, accepted.operation.id);
    operationRepository.completeSync(accepted.operation.id, turnId, 1);
    const res = await callTool(pilotA.secret, 'get_operation', { adventureId: id, operationId: accepted.operation.id, waitSeconds: 0 });
    expect(text(res)).toContain('Pip reached level 3 and can pick a trait');
  });
});
