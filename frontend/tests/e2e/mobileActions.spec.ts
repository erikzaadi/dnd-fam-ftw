import { expect, test } from '@playwright/test';
import { dismissOriginView, suppressFirstRunOverlays } from './helpers';

test.use({ viewport: { width: 390, height: 844 } });

test('tutorial step three opens the dock on phones', async ({ page }) => {
  await suppressFirstRunOverlays(page);
  await page.addInitScript(() => localStorage.setItem('onboarding_tutorial_step', '3'));
  await page.goto('/session/seed-session-1');
  await dismissOriginView(page);
  const sheet = page.getByRole('region', { name: 'Turn actions' });
  await expect(sheet.getByLabel('What do you try?')).toBeInViewport();
  await expect(page.getByRole('button', { name: 'Got it' })).toBeInViewport();
});

test('keeps narration above the dock and supports handle gestures', async ({ page }) => {
  await suppressFirstRunOverlays(page);
  await page.goto('/session/seed-session-1');
  await dismissOriginView(page);
  await page.getByRole('button', { name: 'Actions' }).click();
  const sheet = page.getByRole('region', { name: 'Turn actions' });
  await expect(sheet.getByLabel('What do you try?')).toBeInViewport();
  const story = page.getByLabel('Story narration');
  await expect(story).toBeInViewport();
  await expect.poll(async () => (await sheet.boundingBox())?.y).toBeCloseTo(844 * 0.4, 0);
  const card = await story.boundingBox();
  expect(card!.y + card!.height).toBeLessThanOrEqual(844 * 0.4);
  await page.getByRole('button', { name: 'Expand actions' }).hover();
  await page.mouse.down();
  await page.mouse.move(195, 180);
  await page.mouse.up();
  await expect(sheet).toHaveCSS('height', '844px');
  await page.getByRole('button', { name: 'Collapse actions' }).hover();
  await page.mouse.down();
  await page.mouse.move(195, 240);
  await page.mouse.up();
  await expect(sheet).toBeHidden();
});
