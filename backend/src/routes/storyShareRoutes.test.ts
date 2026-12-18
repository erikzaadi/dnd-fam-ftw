import { storySoFar } from '@dnd-fam-ftw/shared';
import type { AddressInfo } from 'net';
import type { Server } from 'http';
import express from 'express';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resetConfigForTests } from '../config/env.js';
import { runWithUsageContext } from '../lib/usageContext.js';
import { getDb } from '../persistence/database.js';
import { turnHistoryRepository } from '../repositories/turnHistoryRepository.js';
import { deleteAdventure } from '../archive/adventureDeletion.js';
import { accountService } from '../services/accountService.js';
import { createUsageContext } from '../services/usageAttribution.js';
import { cleanupIntegrationEnvironment, insertSessionState, makeTestSession, setupIntegrationEnvironment, type IntegrationTestPaths } from '../tests/integration/testSessionFixtures.js';
import type { SharedStory, StoryShareCreated, StoryShareStatus } from '../types.js';
import { createGameRouter } from './gameRoutes.js';
import { createPublicStoryRouter } from './storyShareRoutes.js';

// Shared story links (#221): create, public read, revoke, and what the public page leaves out.

const ENDED = 'story-share-ended';
const ACTIVE = 'story-share-active';
const WIPED = 'story-share-wiped';

// Private values planted in an ended adventure; none may appear in the public story.
const SECRETS = {
  dmPrep: 'SECRET-DM-PREP the villain is the mayor',
  riddleAnswer: 'SECRET-RIDDLE-ANSWER echo',
  action: 'SECRET-TYPED-ACTION I sneak behind the mayor',
  imagePrompt: 'SECRET-IMAGE-PROMPT moody lantern light',
  quirk: 'SECRET-QUIRK hums constantly',
  history: 'SECRET-HISTORY once robbed a bakery',
  realmName: 'SECRET-REALM-NAME',
  email: 'story-share@example.com',
};

let paths: IntegrationTestPaths;
let server: Server;
let baseUrl: string;
let home: { userId: string; namespaceId: string };

const seedAdventure = async (id: string, namespaceId: string, status: 'active' | 'completed', gameOver = false) => {
  await insertSessionState(makeTestSession({ id, party: [], displayName: 'The Lantern Thief', dmPrep: SECRETS.dmPrep, gameOver }));
  const db = getDb();
  db.prepare('UPDATE sessions SET namespace_id = ?, adventure_status = ?, game_over = ? WHERE id = ?')
    .run(namespaceId, status, gameOver ? 1 : 0, id);
  const insertHero = db.prepare('INSERT INTO characters (id, sessionId, name, class, species, quirk, hp, max_hp, might, magic, mischief, status, avatarUrl, history) VALUES (?, ?, ?, ?, ?, ?, 10, 10, 2, 2, 2, \'active\', ?, ?)');
  insertHero.run(`${id}-pip`, id, 'Pip', 'Rogue', 'Halfling', SECRETS.quirk, '/images/pip.png', SECRETS.history);
  insertHero.run(`${id}-zara`, id, 'Zara', 'Wizard', 'Elf', 'Talks to books', null, null);
  await turnHistoryRepository.addTurnResult(id, {
    narration: 'Willowmere glows with lanterns, but they are going dark.',
    choices: [{ label: 'Answer the riddle', difficulty: 'normal', stat: 'magic', riddleAnswer: SECRETS.riddleAnswer }],
    imagePrompt: SECRETS.imagePrompt,
    imageSuggested: true,
    imageUrl: '/images/scene-1.png',
  }, null);
  await turnHistoryRepository.addTurnResult(id, {
    narration: 'Pip finds silver moth dust leading to the bell tower.',
    choices: [],
    imagePrompt: SECRETS.imagePrompt,
    imageSuggested: false,
    lastAction: { actionAttempt: SECRETS.action, actionResult: { success: true, roll: 15, statUsed: 'mischief', impact: 'normal' } },
  }, `${id}-pip`);
  await turnHistoryRepository.addTurnResult(id, {
    narration: 'The Moon Lantern rises over Willowmere and the whole valley glows.',
    choices: [],
    imagePrompt: null,
    imageSuggested: false,
    turnType: 'conclusion',
  }, null);
};

beforeAll(async () => {
  paths = setupIntegrationEnvironment('story-share-routes');
  resetConfigForTests();
  home = accountService.createUser(SECRETS.email, SECRETS.realmName);
  const other = accountService.createUser('story-share-other@example.com', 'Other');
  await seedAdventure(ENDED, home.namespaceId, 'completed');
  await seedAdventure(ACTIVE, home.namespaceId, 'active');
  await seedAdventure(WIPED, home.namespaceId, 'active', true);

  const app = express();
  app.use(express.json());
  app.use(createPublicStoryRouter());
  app.use((req, _res, next) => {
    const realm = req.header('x-test-realm') === 'other' ? other : home;
    req.namespaceId = realm.namespaceId;
    runWithUsageContext(createUsageContext(realm.namespaceId, realm.userId), next);
  });
  app.use(createGameRouter());
  await new Promise<void>(resolve => {
    server = app.listen(0, () => resolve());
  });
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server.close();
  cleanupIntegrationEnvironment(paths);
  resetConfigForTests();
});

const call = async (method: string, path: string, realm = 'home') => {
  const res = await fetch(`${baseUrl}${path}`, { method, headers: { 'x-test-realm': realm } });
  return { status: res.status, headers: res.headers, text: await res.text() };
};

const share = async (sessionId: string, realm = 'home') => {
  const res = await call('POST', `/session/${sessionId}/story-share`, realm);
  return { status: res.status, body: res.status === 201 ? JSON.parse(res.text) as StoryShareCreated : null };
};

describe('shared story links', () => {
  it('shares an ended adventure and reads it signed out', async () => {
    expect(JSON.parse((await call('GET', `/session/${ENDED}/story-share`)).text)).toEqual({ shared: false, createdAt: null });

    const created = await share(ENDED);
    expect(created.status).toBe(201);
    expect(created.body!.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const status = JSON.parse((await call('GET', `/session/${ENDED}/story-share`)).text) as StoryShareStatus;
    expect(status).toEqual({ shared: true, createdAt: created.body!.createdAt });

    const stored = getDb().prepare('SELECT token_digest FROM story_shares WHERE session_id = ?').all(ENDED) as { token_digest: string }[];
    expect(stored.map(row => row.token_digest)).not.toContain(created.body!.token);

    const res = await call('GET', `/story/${created.body!.token}`);
    expect(res.status).toBe(200);
    expect(res.headers.get('x-robots-tag')).toBe('noindex');
    expect(res.headers.get('cache-control')).toBe('no-store');
    const story = JSON.parse(res.text) as SharedStory;
    expect(story).toEqual({
      status: 'ended',
      recap: null,
      title: 'The Lantern Thief',
      heroes: [
        { name: 'Pip', class: 'Rogue', avatarUrl: '/images/pip.png' },
        { name: 'Zara', class: 'Wizard' },
      ],
      turns: [
        { narration: 'Willowmere glows with lanterns, but they are going dark.', imageUrl: '/images/scene-1.png' },
        { narration: 'Pip finds silver moth dust leading to the bell tower.' },
      ],
      epilogue: 'The Moon Lantern rises over Willowmere and the whole valley glows.',
    });
  });

  it('keeps private details out of the public story', async () => {
    const created = await share(ENDED);
    const res = await call('GET', `/story/${created.body!.token}`);
    expect(res.status).toBe(200);
    for (const secret of [...Object.values(SECRETS), ENDED, home.namespaceId, home.userId, 'Halfling', 'Talks to books']) {
      expect(res.text).not.toContain(secret);
    }
    for (const field of ['dmPrep', 'riddleAnswer', 'actionAttempt', 'imagePrompt', 'quirk', 'history', 'species', 'namespace', 'email', 'userId', 'choices', 'stats', 'encounter', 'id']) {
      expect(res.text).not.toContain(`"${field}`);
    }
  });

  it('stops the link once revoked, and a new share replaces the old link', async () => {
    const first = await share(ENDED);
    const second = await share(ENDED);
    expect((await call('GET', `/story/${first.body!.token}`)).status).toBe(404);
    expect((await call('GET', `/story/${second.body!.token}`)).status).toBe(200);

    const revoked = await call('DELETE', `/session/${ENDED}/story-share`);
    expect(revoked.status).toBe(200);
    expect(JSON.parse(revoked.text)).toEqual({ shared: false, createdAt: null });
    const gone = await call('GET', `/story/${second.body!.token}`);
    expect(gone.status).toBe(404);
    expect(gone.headers.get('x-robots-tag')).toBe('noindex');
  });

  it.each([[ACTIVE, 'in_progress'], [WIPED, 'fallen']])('shares %s without narrator notes', async (id, status) => {
    const labels = ['CURRENT ARC', 'OPEN THREATS', 'NEXT PROMISED BEAT', 'RECENTLY RESOLVED', 'LOCATION STALL', 'FROZEN CONFRONTATION'];
    const summary = ['STORY SO FAR: Pip found a clue.', ...labels.map(label => label + ': hidden')].join('\n');
    getDb().prepare('UPDATE sessions SET storySummary = ? WHERE id = ?').run(summary, id);
    const created = await share(id);
    expect(created.status).toBe(201);
    const res = await call('GET', '/story/' + created.body!.token);
    expect(res.status).toBe(200);
    expect(JSON.parse(res.text)).toMatchObject({ status, recap: 'Pip found a clue.' });
    for (const secret of [...labels, 'hidden', ...Object.values(SECRETS)]) {
      expect(res.text).not.toContain(secret);
    }
  });

  it('refuses members of other realms', async () => {
    expect((await share(ENDED, 'other')).status).toBe(404);
    expect((await call('GET', `/session/${ENDED}/story-share`, 'other')).status).toBe(404);
    expect((await call('DELETE', `/session/${ENDED}/story-share`, 'other')).status).toBe(404);
  });

  it('answers 404 for unknown or malformed tokens', async () => {
    expect((await call('GET', `/story/${'a'.repeat(43)}`)).status).toBe(404);
    expect((await call('GET', '/story/not-a-token')).status).toBe(404);
  });

  it('removes the links with the adventure', async () => {
    const created = await share(ENDED);
    await deleteAdventure(ENDED);
    expect(getDb().prepare('SELECT COUNT(*) AS n FROM story_shares WHERE session_id = ?').get(ENDED)).toMatchObject({ n: 0 });
    expect((await call('GET', `/story/${created.body!.token}`)).status).toBe(404);
  });
});

describe('storySoFar', () => {
  it.each([
    ['STORY SO FAR: A clue.\nCURRENT ARC: private', 'A clue.'],
    ['  STORY SO FAR :   A clue.   OPEN THREATS: private', 'A clue.'],
    ['CURRENT ARC: private\nSTORY SO FAR: Last.', 'Last.'],
    ['STORY SO FAR: \nNEXT PROMISED BEAT: private', null],
    ['Unlabelled rescue', null],
    ['', null],
  ])('extracts only public text from %s', (summary, expected) => {
    expect(storySoFar(summary)).toBe(expected);
  });
});
