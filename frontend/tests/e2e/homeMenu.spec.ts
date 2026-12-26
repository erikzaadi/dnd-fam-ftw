import { expect, test } from '@playwright/test';
import { suppressFirstRunOverlays } from './helpers';

test.beforeEach(async ({ page }) => {
  await suppressFirstRunOverlays(page);
  await page.route('**/api/sessions', route => route.fulfill({ json: [
    { id: 'seed-session-2', displayName: 'Current', party: [] },
    { id: 'seed-session-1', displayName: 'Forest', party: [{ id: 'pip', name: 'Pip' }] },
    { id: 'seed-session-6', displayName: 'Fallen keep', gameOver: true, party: [] },
  ] }));
});

test('row plays and its menu supports keyboard and outside clicks', async ({ page }) => {
  await page.goto('/');
  const options = page.getByRole('button', { name: 'Options for Forest' });
  await options.press('Enter');
  const items = page.getByRole('menuitem');
  await expect(items).toHaveText(['Heroes', 'Recap', 'Car mode', 'Edit', 'Delete']);
  await page.keyboard.press('ArrowDown');
  await expect(items.nth(1)).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(options).toBeFocused();
  await expect(items).toHaveCount(0);
  await options.click();
  await page.getByText('Continue', { exact: true }).click();
  await expect(items).toHaveCount(0);
  await page.getByText('Forest', { exact: true }).click();
  await expect(page).toHaveURL(/\/session\/seed-session-1$/);
});

test('TV options omit Delete and fallen rows open the recap', async ({ page }) => {
  await page.route('**/api/auth/config', route => route.fulfill({ json: { enabled: true } }));
  await page.route('**/api/auth/me', route => route.fulfill({ json: { email: 'tv@example.test', namespaceId: 'local', deviceSession: true } }));
  await page.goto('/');
  await page.getByRole('button', { name: 'Options for Fallen keep' }).click();
  await expect(page.getByRole('menuitem')).toHaveText(['Heroes', 'Recap', 'Info']);
  await page.keyboard.press('Escape');
  await page.getByText('Fallen keep', { exact: false }).last().click();
  await expect(page).toHaveURL(/\/session\/seed-session-6\/recap$/);
});
