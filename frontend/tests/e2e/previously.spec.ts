import { expect, test } from '@playwright/test';
import { suppressFirstRunOverlays } from './helpers';

test('Previously offers the free summary and opens the requested recap view', async ({ page }) => {
  await suppressFirstRunOverlays(page);
  const id = 'seed-session-1';
  await page.route('**/api/sessions', route => route.fulfill({
    json: [{ id, lastPlayedAt: new Date(Date.now() - 7 * 3600000).toISOString(), storySummary: 'The dragon escaped.' }],
  }));
  let summaries = 0;
  await page.route('**/api/session/*/summary', route => {
    summaries++;
    return route.fulfill({ json: { summary: 'A full recap.' } });
  });
  await page.goto(`/session/${id}`);
  const card = page.getByRole('dialog', { name: 'Previously' });
  await expect(card.getByText('The dragon escaped.')).toBeVisible();
  expect(summaries).toBe(0);
  await card.getByText('Read the recap').click();
  await expect(page.getByText('A full recap.')).toBeVisible();
  await page.getByRole('button', { name: 'Enter Adventure', exact: true }).click();
  await expect(page.getByText('What do you try?', { exact: true })).toBeVisible();
  await expect(card).toHaveCount(0);
  await page.goto('/');
  await page.goto(`/session/${id}`);
  await card.getByText('Watch the movie').click();
  await expect(page.getByRole('button', { name: /Pause/ })).toBeVisible();
});
