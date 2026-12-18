import os from 'os';
import path from 'path';
import fs from 'fs';
import type { Server } from 'http';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { initializeDatabase } from '../persistence/database.js';
import { readSharedHero } from '../services/heroShareService.js';
import { resetMcpRateLimits } from './auth.js';
import { createPilot, insertSession, makeCallTool, setMcpTestEnv, startMcpServer } from './testHarness.js';

const DB_PATH = path.join(os.tmpdir(), `dnd-mcp-share-test-${Date.now()}.sqlite`);

let server: Server;
let callTool: ReturnType<typeof makeCallTool>;
let pilotA: ReturnType<typeof createPilot>;
let pilotB: ReturnType<typeof createPilot>;
let reader: ReturnType<typeof createPilot>;
let seq = 0;

type Share = { heroId: string; shared: boolean; since: string | null; link: string | null };
type Response = Awaited<ReturnType<typeof callTool>>;
const structured = (response: Response) => response.body?.result?.structuredContent as Share;
const isError = (response: Response) => response.body?.result?.isError === true;
const text = (response: Response) => response.body?.result?.content?.[0]?.text ?? '';
const tokenOf = (link: string | null) => link?.split('/hero/')[1] ?? '';

const newSession = () => {
  const id = `share-${++seq}`;
  const heroId = insertSession(id, pilotA.namespaceId, `Troll Bridge ${seq}`);
  return { id, heroId };
};
const heroLink = (id: string, heroId: string, action: string, extra: Record<string, unknown> = {}, secret = pilotA.secret) =>
  callTool(secret, 'hero_share_link', { adventureId: id, heroId, action, ...extra });

beforeAll(() => {
  setMcpTestEnv(DB_PATH);
  process.env.FRONTEND_URL = 'https://dnd.example.com';
  initializeDatabase();
  pilotA = createPilot('share-a@example.com');
  pilotB = createPilot('share-b@example.com');
  reader = createPilot('share-reader@example.com', []);
  const started = startMcpServer();
  server = started.server;
  callTool = makeCallTool(started.baseUrl);
});

beforeEach(() => {
  resetMcpRateLimits();
});

afterAll(() => {
  server?.close();
  delete process.env.FRONTEND_URL;
  fs.rmSync(DB_PATH, { force: true });
});

describe('hero_share_link', () => {
  it('shows the status before and after a link is made', async () => {
    const { id, heroId } = newSession();
    expect(structured(await heroLink(id, heroId, 'status'))).toEqual({ heroId, shared: false, since: null, link: null });
    const created = structured(await heroLink(id, heroId, 'create', { confirmPublic: true }));
    const after = await heroLink(id, heroId, 'status');
    expect(structured(after)).toEqual({ heroId, shared: true, since: created.since, link: null });
    expect(text(after)).toContain('can\'t be shown again');
  });

  it('writes nothing without confirmPublic', async () => {
    const { id, heroId } = newSession();
    const res = await heroLink(id, heroId, 'create');
    expect(isError(res)).toBe(true);
    expect(text(res)).toContain('public to anyone with the link');
    expect(text(res)).toContain('(confirm_public_required)');
    expect(structured(await heroLink(id, heroId, 'status')).shared).toBe(false);
  });

  it('returns a link the public hero route reads, and a second link turns the first off', async () => {
    const { id, heroId } = newSession();
    const first = structured(await heroLink(id, heroId, 'create', { confirmPublic: true }));
    expect(first.link).toMatch(/^https:\/\/dnd\.example\.com\/hero\/[A-Za-z0-9_-]{43}$/);
    expect(await readSharedHero(tokenOf(first.link))).toMatchObject({ name: 'Pip', class: 'Bard' });
    const second = structured(await heroLink(id, heroId, 'create', { confirmPublic: true }));
    expect(second.link).not.toBe(first.link);
    expect(await readSharedHero(tokenOf(first.link))).toBeNull();
    expect(await readSharedHero(tokenOf(second.link))).toMatchObject({ name: 'Pip' });
  });

  it('stop turns the link off', async () => {
    const { id, heroId } = newSession();
    const created = structured(await heroLink(id, heroId, 'create', { confirmPublic: true }));
    const stopped = await heroLink(id, heroId, 'stop');
    expect(structured(stopped)).toEqual({ heroId, shared: false, since: null, link: null });
    expect(await readSharedHero(tokenOf(created.link))).toBeNull();
  });

  it('lets a read-only connection check the status but not make or stop a link', async () => {
    const id = `share-${++seq}`;
    const heroId = insertSession(id, reader.namespaceId, 'Reader Bridge');
    expect(structured(await heroLink(id, heroId, 'status', {}, reader.secret)).shared).toBe(false);
    for (const action of ['create', 'stop']) {
      const res = await heroLink(id, heroId, action, { confirmPublic: true }, reader.secret);
      expect(isError(res)).toBe(true);
      expect(text(res)).toContain('cannot change sharing');
    }
    expect(structured(await heroLink(id, heroId, 'status', {}, reader.secret)).shared).toBe(false);
  });

  it('does not find an unknown hero or another realm\'s adventure', async () => {
    const { id, heroId } = newSession();
    const unknown = await heroLink(id, 'nobody', 'status');
    expect(text(unknown)).toContain('(hero_not_found)');
    const other = await heroLink(id, heroId, 'create', { confirmPublic: true }, pilotB.secret);
    expect(text(other)).toContain('Adventure not found');
    expect(structured(await heroLink(id, heroId, 'status')).shared).toBe(false);
  });
});
