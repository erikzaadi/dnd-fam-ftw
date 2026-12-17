import { expect, test } from '@playwright/test';
import { suppressFirstRunOverlays } from './helpers';

// Seeded as a completed one-evening adventure.
const SESSION_ID = 'seed-session-9';

test('reads the Chronicle of an ended adventure and returns to the ending', async ({ page }) => {
  await suppressFirstRunOverlays(page);
  await page.goto(`/session/${SESSION_ID}`);
  await page.getByRole('button', { name: 'View Chronicle' }).click();
  await expect(page.getByRole('heading', { name: 'Chronicle' })).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/session/${SESSION_ID}$`));

  await page.getByRole('button', { name: /^1/ }).click();
  await page.getByRole('button', { name: 'Close chronicle' }).click();
  await expect(page.getByRole('heading', { name: 'Chronicle' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Continue this world' })).toBeVisible();
});

test('reads the Chronicle of a fallen party', async ({ page }) => {
  await suppressFirstRunOverlays(page);
  await page.route(`**/api/session/${SESSION_ID}`, async route => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...await response.json(), gameOver: true } });
  });
  await page.route(`**/api/session/${SESSION_ID}/snapshot*`, route => route.abort());
  await page.goto(`/session/${SESSION_ID}`);
  await expect(page.getByRole('heading', { name: 'Campaign Over' })).toBeVisible();
  await page.getByRole('button', { name: 'View Chronicle' }).click();
  await expect(page.getByRole('heading', { name: 'Chronicle' })).toBeVisible();
  await page.getByRole('button', { name: 'Close chronicle' }).click();
  await expect(page.getByRole('heading', { name: 'Campaign Over' })).toBeVisible();
});
