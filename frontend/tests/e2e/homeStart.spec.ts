import { expect, test } from '@playwright/test';
import { suppressFirstRunOverlays } from './helpers';

test.beforeEach(async ({ page }) => {
  await suppressFirstRunOverlays(page);
});

test('empty realm offers guided play or a link to start your own', async ({ page }) => {
  await page.route('**/api/sessions', route => route.fulfill({ json: [] }));
  await page.goto('/');
  await expect(page.getByRole('button', { name: /GET ME ROLLIN/ })).toBeVisible();
  await expect(page.getByRole('link', { name: 'or start your own' })).toHaveAttribute('href', '/create-session');
  await expect(page.getByRole('button', { name: 'Roll the Bones' })).toBeVisible();
});

test('a new browser in a populated realm offers the chooser and one-tap play', async ({ page }) => {
  await page.route('**/api/sessions', route => route.fulfill({ json: [{ id: 'done', displayName: 'Lost', gameOver: true, party: [] }] }));
  await page.route('**/api/namespace/limits', route => route.fulfill({ json: { maxSessions: 5, sessionCount: 1 } }));
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'New adventure (1/5)' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Roll the Bones' })).toBeVisible();
  await expect(page.getByRole('button', { name: /GET ME ROLLIN|Campaign Templates/ })).toHaveCount(0);
  await page.keyboard.press('n');
  await expect(page).toHaveURL(/\/create-session$/);
});

test('the limit replaces the start controls', async ({ page }) => {
  await page.route('**/api/namespace/limits', route => route.fulfill({ json: { maxSessions: 2, sessionCount: 2 } }));
  await page.goto('/');
  await expect(page.getByText('ADVENTURE LIMIT REACHED')).toBeVisible();
  await expect(page.getByText('2 / 2 adventures - delete one to start another')).toBeVisible();
  await expect(page.getByRole('button', { name: /New adventure|Roll the Bones|GET ME ROLLIN/ })).toHaveCount(0);
});
