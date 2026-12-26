import type { AddressInfo } from 'net';
import type { Server } from 'http';
import express from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { resetConfigForTests } from '../config/env.js';
import { runWithUsageContext } from '../lib/usageContext.js';
import { getDb } from '../persistence/database.js';
import { deleteAdventure } from '../archive/adventureDeletion.js';
import { accountService } from '../services/accountService.js';
import { resetPreviewTemplateCacheForTests } from '../services/sharePreviewService.js';
import { createUsageContext } from '../services/usageAttribution.js';
import { cleanupIntegrationEnvironment, insertSessionState, makeTestSession, setupIntegrationEnvironment, type IntegrationTestPaths } from '../tests/integration/testSessionFixtures.js';
import type { HeroShareCreated, HeroShareStatus, SharedHero } from '../types.js';
import { createGameRouter } from './gameRoutes.js';
import { createPublicHeroRouter } from './heroShareRoutes.js';

// Shared hero links (#243): create, public read, revoke, link previews, and what the
// public card leaves out.

const ADVENTURE = 'hero-share-adventure';
const PUTWICK = `${ADVENTURE}-putwick`;
const ZARA = `${ADVENTURE}-zara`;
const MOTE = `${ADVENTURE}-mote`;
const QUIRK = 'hums constantly';
const PORTRAIT = 'https://images.example.com/generated/putwick.png';

// Private values planted in the adventure; none may appear in the public card.
const SECRETS = {
  dmPrep: 'SECRET-DM-PREP the villain is the mayor',
  traitEffect: 'school_damage',
  traitOffer: 'SECRET-TRAIT-OFFER',
  history: 'SECRET-HISTORY once robbed a bakery',
  otherHero: 'SECRET-OTHER-HERO Zara',
  realmName: 'SECRET-REALM-NAME',
  email: 'hero-share@example.com',
};

const INDEX_HTML = `<!doctype html>
<html lang="en">
    <head>
        <title>Fam D&amp;D FTW</title>
        <meta property="og:title" content="Fam D&amp;D FTW" />
        <meta property="og:description" content="AI-powered family D&amp;D." />
        <script type="module" crossorigin src="/assets/index-abc123.js"></script>
    </head>
    <body><div id="root"></div></body>
</html>`;

let paths: IntegrationTestPaths;
let frontend: Server;
let backend: Server;
let frontendUrl: string;
let baseUrl: string;
let home: { userId: string; namespaceId: string };

const listen = async (app: express.Express): Promise<{ server: Server; url: string }> => {
  const server = await new Promise<Server>(resolve => {
    const s = app.listen(0, () => resolve(s));
  });
  return { server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
};

beforeAll(async () => {
  const site = express();
  site.get('/index.html', (_req, res) => {
    res.type('html').send(INDEX_HTML);
  });
  ({ server: frontend, url: frontendUrl } = await listen(site));

  paths = setupIntegrationEnvironment('hero-share-routes');
  process.env.FRONTEND_URL = frontendUrl;
  resetConfigForTests();
  home = accountService.createUser(SECRETS.email, SECRETS.realmName);
  const other = accountService.createUser('hero-share-other@example.com', 'Other');

  await insertSessionState(makeTestSession({ id: ADVENTURE, party: [], displayName: 'The Lantern Thief', dmPrep: SECRETS.dmPrep }));
  const db = getDb();
  db.prepare('UPDATE sessions SET namespace_id = ? WHERE id = ?').run(home.namespaceId, ADVENTURE);
  const insertHero = db.prepare('INSERT INTO characters (id, sessionId, name, class, species, quirk, hp, max_hp, might, magic, mischief, status, avatarUrl, history, level, xp) VALUES (?, ?, ?, ?, ?, ?, 10, 10, 2, 2, 2, \'active\', ?, ?, ?, 0)');
  insertHero.run(PUTWICK, ADVENTURE, 'Putwick', 'Bard', 'Gnome', QUIRK, PORTRAIT, SECRETS.history, 10);
  insertHero.run(ZARA, ADVENTURE, SECRETS.otherHero, 'Wizard', 'Elf', 'Talks to books', null, null, 3);
  insertHero.run(MOTE, ADVENTURE, 'Mote', 'Cleric', 'Human', '  ', null, null, 1);
  db.prepare('UPDATE characters SET traits = ?, trait_offer = ? WHERE id = ?').run(
    JSON.stringify([
      { name: 'Loud Lute', description: 'Songs that sting.', level: 2, effect: { kind: SECRETS.traitEffect, school: 'fire', bonus: 1 } },
      { name: 'Rally', description: 'Cheers an ally on.', support: true, level: 4, effect: { kind: 'support', support: 'heal', target: 'ally', amount: 2 } },
    ]),
    JSON.stringify({ level: 10, options: [{ name: SECRETS.traitOffer, description: 'Not picked yet.' }] }),
    PUTWICK,
  );

  const app = express();
  app.use(express.json());
  app.use(createPublicHeroRouter());
  app.use((req, _res, next) => {
    const realm = req.header('x-test-realm') === 'other' ? other : home;
    req.namespaceId = realm.namespaceId;
    runWithUsageContext(createUsageContext(realm.namespaceId, realm.userId), next);
  });
  app.use(createGameRouter());
  ({ server: backend, url: baseUrl } = await listen(app));
});

beforeEach(() => {
  resetPreviewTemplateCacheForTests();
});

afterAll(() => {
  backend.close();
  frontend.close();
  cleanupIntegrationEnvironment(paths);
  delete process.env.FRONTEND_URL;
  resetConfigForTests();
});

const call = async (method: string, path: string, realm = 'home') => {
  const res = await fetch(`${baseUrl}${path}`, { method, headers: { 'x-test-realm': realm } });
  return { status: res.status, headers: res.headers, text: await res.text() };
};

const sharePath = (heroId: string) => `/session/${ADVENTURE}/heroes/${heroId}/share`;

const share = async (heroId: string, realm = 'home') => {
  const res = await call('POST', sharePath(heroId), realm);
  return { status: res.status, body: res.status === 201 ? JSON.parse(res.text) as HeroShareCreated : null };
};

const metaContent = (html: string, attr: 'name' | 'property', key: string): string[] =>
  [...html.matchAll(new RegExp(`<meta ${attr}="${key}" content="([^"]*)" />`, 'g'))].map(match => match[1]);

describe('shared hero links', () => {
  it('shares a hero and reads the card signed out', async () => {
    expect(JSON.parse((await call('GET', sharePath(PUTWICK))).text)).toEqual({ shared: false, createdAt: null });

    const created = await share(PUTWICK);
    expect(created.status).toBe(201);
    expect(created.body!.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const status = JSON.parse((await call('GET', sharePath(PUTWICK))).text) as HeroShareStatus;
    expect(status).toEqual({ shared: true, createdAt: created.body!.createdAt });
    // Sharing one hero leaves the others unshared.
    expect(JSON.parse((await call('GET', sharePath(ZARA))).text)).toEqual({ shared: false, createdAt: null });

    const stored = getDb().prepare('SELECT token_digest FROM hero_shares WHERE character_id = ?').all(PUTWICK) as { token_digest: string }[];
    expect(stored.map(row => row.token_digest)).not.toContain(created.body!.token);

    const res = await call('GET', `/hero/${created.body!.token}`);
    expect(res.status).toBe(200);
    expect(res.headers.get('x-robots-tag')).toBe('noindex');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(JSON.parse(res.text) as SharedHero).toEqual({
      name: 'Putwick',
      class: 'Bard',
      levelLabel: 'Level 10, Ten-acious',
      avatarUrl: PORTRAIT,
      adventureTitle: 'The Lantern Thief',
      quirk: QUIRK,
      traits: [
        { name: 'Loud Lute', description: 'Songs that sting.', whenItWorks: 'Adds +1 damage when Putwick hits with fire. Works on a successful roll.' },
        { name: 'Rally', description: 'Cheers an ally on.', support: true, whenItWorks: 'Adds +2 healing when Putwick heals a teammate. Works on a successful roll.' },
      ],
    });
  });

  it('leaves out the quirk and traits when the hero has none', async () => {
    const created = await share(MOTE);
    const hero = JSON.parse((await call('GET', `/hero/${created.body!.token}`)).text) as SharedHero;
    expect(hero).not.toHaveProperty('quirk');
    expect(hero).not.toHaveProperty('traits');
  });

  it('keeps private details out of the public card', async () => {
    const created = await share(PUTWICK);
    const res = await call('GET', `/hero/${created.body!.token}`);
    expect(res.status).toBe(200);
    for (const secret of [...Object.values(SECRETS), ADVENTURE, PUTWICK, home.namespaceId, home.userId, 'Gnome', 'Talks to books']) {
      expect(res.text).not.toContain(secret);
    }
    for (const field of ['dmPrep', 'effect', 'traitOffer', 'history', 'species', 'stats', 'inventory', 'xp', 'namespace', 'email', 'userId', 'id']) {
      expect(res.text).not.toContain(`"${field}`);
    }
  });

  it('stops the link once revoked, and a new share replaces the old link', async () => {
    const first = await share(PUTWICK);
    const second = await share(PUTWICK);
    expect((await call('GET', `/hero/${first.body!.token}`)).status).toBe(404);
    expect((await call('GET', `/hero/${second.body!.token}`)).status).toBe(200);

    const revoked = await call('DELETE', sharePath(PUTWICK));
    expect(JSON.parse(revoked.text)).toEqual({ shared: false, createdAt: null });
    const gone = await call('GET', `/hero/${second.body!.token}`);
    expect(gone.status).toBe(404);
    expect(JSON.parse(gone.text)).toEqual({ error: 'hero_not_shared' });
  });

  it('refuses members of other realms and heroes outside the adventure', async () => {
    expect((await share(PUTWICK, 'other')).status).toBe(404);
    expect((await call('GET', sharePath(PUTWICK), 'other')).status).toBe(404);
    expect((await call('DELETE', sharePath(PUTWICK), 'other')).status).toBe(404);
    const missing = await share('no-such-hero');
    expect(missing.status).toBe(404);
    expect(getDb().prepare('SELECT COUNT(*) AS n FROM hero_shares WHERE character_id = ?').get('no-such-hero')).toMatchObject({ n: 0 });
  });

  it('answers 404 for unknown or malformed tokens', async () => {
    expect((await call('GET', `/hero/${'a'.repeat(43)}`)).status).toBe(404);
    expect((await call('GET', '/hero/not-a-token')).status).toBe(404);
  });

  it('fills the link preview, and shows the generic one once revoked', async () => {
    const created = await share(PUTWICK);
    const filled = await call('GET', `/preview/hero/${created.body!.token}`);
    expect(filled.status).toBe(200);
    expect(filled.headers.get('x-robots-tag')).toBe('noindex');
    expect(metaContent(filled.text, 'property', 'og:title')).toEqual(['Putwick, Level 10, Ten-acious']);
    expect(metaContent(filled.text, 'property', 'og:description')).toEqual(['Putwick the Bard, a hero of The Lantern Thief.']);
    expect(metaContent(filled.text, 'property', 'og:image')).toEqual([PORTRAIT]);
    expect(metaContent(filled.text, 'property', 'og:url')).toEqual([`${frontendUrl}/hero/${created.body!.token}`]);
    expect(metaContent(filled.text, 'name', 'twitter:card')).toEqual(['summary_large_image']);
    expect(metaContent(filled.text, 'name', 'twitter:image')).toEqual([PORTRAIT]);
    expect(metaContent(filled.text, 'name', 'robots')).toEqual(['noindex']);
    expect(filled.text).not.toContain(QUIRK);

    await call('DELETE', sharePath(PUTWICK));
    const generic = await call('GET', `/preview/hero/${created.body!.token}`);
    expect(generic.status).toBe(200);
    expect(generic.text).not.toContain('Putwick');
    expect(metaContent(generic.text, 'property', 'og:title')).toEqual(['Fam D&amp;D FTW']);
    expect(metaContent(generic.text, 'name', 'robots')).toEqual(['noindex']);
  });

  it('removes the links with the adventure', async () => {
    const created = await share(PUTWICK);
    await deleteAdventure(ADVENTURE);
    expect(getDb().prepare('SELECT COUNT(*) AS n FROM hero_shares WHERE session_id = ?').get(ADVENTURE)).toMatchObject({ n: 0 });
    expect((await call('GET', `/hero/${created.body!.token}`)).status).toBe(404);
  });
});
