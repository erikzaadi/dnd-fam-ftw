import type { AddressInfo } from 'net';
import type { Server } from 'http';
import express from 'express';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { resetConfigForTests } from '../config/env.js';
import { getDb } from '../persistence/database.js';
import { turnHistoryRepository } from '../repositories/turnHistoryRepository.js';
import { accountService } from '../services/accountService.js';
import { createStoryShare, revokeStoryShare } from '../services/storyShareService.js';
import { previewDescription, renderPreviewPage, resetPreviewTemplateCacheForTests } from '../services/sharePreviewService.js';
import { cleanupIntegrationEnvironment, insertSessionState, makeTestSession, setupIntegrationEnvironment, type IntegrationTestPaths } from '../tests/integration/testSessionFixtures.js';
import { createPublicStoryRouter } from './storyShareRoutes.js';

// Link previews for shared stories (#223): the website's index.html with the story's
// Open Graph tags, generic tags once the link is revoked, and noindex either way.

const STORY = 'story-preview-ended';
const TITLE = 'The Lantern Thief & the "Moon" <Bell>';

// A built index.html, as the frontend serves it (absolute og:image and og:url come from
// the build, linkPreviewPlugin in frontend/vite.config.ts).
const indexHtml = (site: string) => `<!doctype html>
<html lang="en">
    <head>
        <meta charset="UTF-8" />
        <title>Fam D&amp;D FTW</title>
        <meta name="description" content="AI-powered family D&amp;D." />
        <meta property="og:title" content="Fam D&amp;D FTW" />
        <meta property="og:description" content="AI-powered family D&amp;D." />
        <meta property="og:type" content="website" />
        <meta property="og:site_name" content="Fam D&amp;D FTW" />
        <meta name="twitter:card" content="summary_large_image" />
        <meta property="og:image" content="${site}/images/link_preview.jpg">
        <meta property="og:image:width" content="1200">
        <meta property="og:image:height" content="685">
        <meta property="og:url" content="${site}/">
        <script type="module" crossorigin src="/assets/index-abc123.js"></script>
    </head>
    <body><div id="root"></div></body>
</html>`;

let paths: IntegrationTestPaths;
let frontend: Server;
let backend: Server;
let frontendUrl: string;
let baseUrl: string;
let indexRequests = 0;

const listen = async (app: express.Express): Promise<{ server: Server; url: string }> => {
  const server = await new Promise<Server>(resolve => {
    const s = app.listen(0, () => resolve(s));
  });
  return { server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
};

beforeAll(async () => {
  const site = express();
  site.get('/index.html', (_req, res) => {
    indexRequests++;
    res.type('html').send(indexHtml(frontendUrl));
  });
  ({ server: frontend, url: frontendUrl } = await listen(site));

  paths = setupIntegrationEnvironment('story-preview-routes');
  process.env.FRONTEND_URL = frontendUrl;
  resetConfigForTests();
  const home = accountService.createUser('story-preview@example.com', 'Preview Realm');

  await insertSessionState(makeTestSession({ id: STORY, party: [], displayName: TITLE }));
  getDb().prepare('UPDATE sessions SET namespace_id = ?, adventure_status = ? WHERE id = ?')
    .run(home.namespaceId, 'completed', STORY);
  await turnHistoryRepository.addTurnResult(STORY, {
    narration: '**Willowmere** glows with lanterns, but <they> are going dark.\nA second line stays out.',
    choices: [],
    imagePrompt: null,
    imageSuggested: false,
    imageUrl: '/test-images/relative-scene.png',
  }, null);
  await turnHistoryRepository.addTurnResult(STORY, {
    narration: 'Pip finds silver moth dust leading to the bell tower.',
    choices: [],
    imagePrompt: null,
    imageSuggested: false,
    imageUrl: 'https://images.example.com/generated/scene-2.png',
  }, null);

  const app = express();
  app.use(createPublicStoryRouter());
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

const page = async (token: string) => {
  const res = await fetch(`${baseUrl}/preview/story/${token}`);
  return { status: res.status, headers: res.headers, html: await res.text() };
};

const metaContent = (html: string, attr: 'name' | 'property', key: string): string[] =>
  [...html.matchAll(new RegExp(`<meta ${attr}="${key}" content="([^"]*)" />`, 'g'))].map(match => match[1]);

describe('shared story link previews', () => {
  it('fills the story title, first line and first absolute scene picture', async () => {
    const { token } = createStoryShare(STORY, null);
    const res = await page(token);

    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toMatch(/^text\/html/);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('x-robots-tag')).toBe('noindex');

    const escapedTitle = 'The Lantern Thief &amp; the &quot;Moon&quot; &lt;Bell&gt;';
    expect(res.html).toContain(`<title>${escapedTitle}</title>`);
    expect(res.html).not.toContain('<Bell>');
    expect(metaContent(res.html, 'property', 'og:title')).toEqual([escapedTitle]);
    expect(metaContent(res.html, 'property', 'og:description')).toEqual(['Willowmere glows with lanterns, but &lt;they&gt; are going dark.']);
    // The relative picture can't be fetched by a chat app, so the first absolute one is used.
    expect(metaContent(res.html, 'property', 'og:image')).toEqual(['https://images.example.com/generated/scene-2.png']);
    expect(metaContent(res.html, 'property', 'og:url')).toEqual([`${frontendUrl}/story/${token}`]);
    expect(metaContent(res.html, 'name', 'twitter:card')).toEqual(['summary_large_image']);
    expect(metaContent(res.html, 'name', 'robots')).toEqual(['noindex']);
    expect(metaContent(res.html, 'property', 'og:image:width')).toEqual([]);
    expect(res.html.match(/og:site_name/g)).toHaveLength(1);
    // The app still loads.
    expect(res.html).toContain('<script type="module" crossorigin src="/assets/index-abc123.js"></script>');
    expect(res.html).toContain('<div id="root"></div>');
  });

  it('uses the public recap while the adventure is in progress', async () => {
    const update = getDb().prepare('UPDATE sessions SET adventure_status = ?, storySummary = ? WHERE id = ?');
    update.run('active', 'STORY SO FAR: A clue.\nCURRENT ARC: private', STORY);
    try {
      const { token } = createStoryShare(STORY, null);
      const { html } = await page(token);
      expect(metaContent(html, 'property', 'og:description')).toEqual(['A clue.']);
      expect(html).not.toContain('private');
    } finally {
      update.run('completed', '', STORY);
    }
  });

  it('shows the generic preview once the link is revoked, and for unknown links', async () => {
    const { token } = createStoryShare(STORY, null);
    revokeStoryShare(STORY);

    for (const link of [token, 'not-a-real-token']) {
      const res = await page(link);
      expect(res.status).toBe(200);
      expect(res.html).not.toContain('Lantern Thief');
      expect(res.html).not.toContain('Willowmere');
      expect(res.html).toContain('<title>Fam D&amp;D FTW</title>');
      expect(metaContent(res.html, 'property', 'og:title')).toEqual(['Fam D&amp;D FTW']);
      expect(metaContent(res.html, 'property', 'og:image')).toEqual([`${frontendUrl}/images/link_preview.jpg`]);
      expect(metaContent(res.html, 'property', 'og:image:width')).toEqual(['1200']);
      expect(metaContent(res.html, 'property', 'og:url')).toEqual([`${frontendUrl}/`]);
      expect(metaContent(res.html, 'name', 'twitter:card')).toEqual(['summary_large_image']);
      expect(metaContent(res.html, 'name', 'robots')).toEqual(['noindex']);
    }
  });

  it('keeps the template for a minute', async () => {
    const before = indexRequests;
    await page('not-a-real-token');
    await page('not-a-real-token');
    expect(indexRequests - before).toBe(1);
  });
});

describe('preview helpers', () => {
  it('cuts a long first line at a word', () => {
    const description = previewDescription(`${'word '.repeat(60)}\nsecond`);
    expect(description.length).toBeLessThanOrEqual(200);
    expect(description.endsWith('word…')).toBe(true);
  });

  it('leaves a template without managed tags loadable', () => {
    const html = renderPreviewPage('<html><head></head><body></body></html>', { title: 'T', description: 'D', imageUrl: null }, null);
    expect(html).toContain('<title>T</title>');
    expect(html).toContain('<meta name="twitter:card" content="summary" />');
    expect(html.indexOf('</head>')).toBeGreaterThan(html.indexOf('<title>'));
  });
});
