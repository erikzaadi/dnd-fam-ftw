import { existsSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { suppressFirstRunOverlays, suppressSetupTutorials } from '../helpers.ts';
import { BASELINE_DIR, OUT_DIR } from './output.ts';
import { SCREENS } from './screens.ts';

// Takes a picture of each screen in SCREENS (ids with commas or spaces; all when unset),
// phone and wide, into SCREENS_OUT. With SCREENS_BASELINE it also compares them with that
// folder; summarize.mjs reads the result. See CONTRIBUTING.md, Screenshots.

const SIZES = {
  phone: { width: 390, height: 844 },
  wide: { width: 1280, height: 900 },
};

const requested = process.env.SCREENS?.split(/[\s,]+/).filter(Boolean);
const unknown = requested?.filter(id => !SCREENS.some(screen => screen.id === id)) ?? [];
if (unknown.length > 0) {
  throw new Error(`Unknown screens: ${unknown.join(', ')}. Known: ${SCREENS.map(screen => screen.id).join(', ')}`);
}
const picked = requested ? SCREENS.filter(screen => requested.includes(screen.id)) : SCREENS;

// From the first paint: an entrance animation cut short later leaves slightly different pixels.
const freezeFromStart = (page: Page): Promise<void> => page.addInitScript(() => {
  const style = document.createElement('style');
  style.textContent = '*, *::before, *::after { animation: none !important; transition: none !important; }';
  new MutationObserver((_, observer) => {
    if (document.head) {
      document.head.append(style);
      observer.disconnect();
    }
  }).observe(document, { childList: true, subtree: true });
});

const settle = async (page: Page): Promise<void> => {
  // Off whatever the setup clicked last, so no tooltip is open.
  await page.mouse.move(0, 0);
  await page.evaluate(() => document.fonts.ready);
  // SSE keeps the network busy, so networkidle never fires.
  await page.waitForTimeout(750);
  // Chrome keeps layers drawn while the page was still loading, with slightly different text.
  // Hiding the page for a frame makes it draw everything again.
  await page.evaluate(async () => {
    const frame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    document.body.style.display = 'none';
    await frame();
    document.body.style.display = '';
    await frame();
  });
};

// A picture of an element pads what its scroll area hides with white, so clip to what shows.
const visiblePart = (element: Locator) => element.evaluate(node => new Promise<{ x: number; y: number; width: number; height: number }>(resolve => {
  new IntersectionObserver(([entry], observer) => {
    observer.disconnect();
    const { x, y, width, height } = entry.intersectionRect;
    resolve({ x, y, width, height });
  }).observe(node);
}));

// One page load can draw about 100 edge pixels of a title differently, hence the 200. The colour
// threshold is far below Playwright's 0.2, which misses changes between two dark colours.
const compare = (picture: Buffer, name: string): void => {
  if (BASELINE_DIR && existsSync(path.join(BASELINE_DIR, name))) {
    // An array: Playwright turns the dots of a plain string into hyphens.
    expect.soft(picture, name).toMatchSnapshot([name], { threshold: 0.02, maxDiffPixels: 200 });
  }
};

for (const screen of picked) {
  for (const [size, viewport] of Object.entries(SIZES)) {
    test(`${screen.id} ${size}`, async ({ page, request }) => {
      await freezeFromStart(page);
      await suppressFirstRunOverlays(page);
      await suppressSetupTutorials(page);
      await page.clock.setFixedTime(new Date('2026-01-01T12:00:00Z'));
      await page.setViewportSize(size === 'wide' ? { ...viewport, width: screen.wideWidth ?? viewport.width } : viewport);
      await screen.setup(page, request);
      await settle(page);
      const name = `${screen.id}.${size}.png`;
      compare(await page.screenshot({ path: path.join(OUT_DIR, name), fullPage: true }), name);
      if (screen.crop) {
        // Hidden copies stay in the page: the wide layout's panels on a phone and the reverse.
        const crop = `${screen.id}.${size}.crop.png`;
        const clip = await visiblePart(page.getByTestId(screen.crop).filter({ visible: true }));
        compare(await page.screenshot({ path: path.join(OUT_DIR, crop), clip }), crop);
      }
    });
  }
}

// Only what is on disk: a screen that failed has no picture.
test.afterAll(() => {
  const screens = picked.map(({ id, title }) => ({
    id,
    title,
    files: Object.keys(SIZES)
      .flatMap(size => [`${id}.${size}.png`, `${id}.${size}.crop.png`])
      .filter(name => existsSync(path.join(OUT_DIR, name))),
  }));
  writeFileSync(path.join(OUT_DIR, 'manifest.json'), `${JSON.stringify({ screens }, null, 2)}\n`);
});
