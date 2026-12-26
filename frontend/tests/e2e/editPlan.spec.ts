import { expect, test } from '@playwright/test';
import { suppressFirstRunOverlays } from './helpers';

test('Home previews the plan and reopens the same dialog after Cancel and Save', async ({ page }) => {
  await suppressFirstRunOverlays(page);
  const adventure = {
    id: 'plan', displayName: 'The Bells', difficulty: 'normal', gameMode: 'balanced',
    worldDescription: 'Belltown', dmPrep: 'PREMISE: A missing bell.', party: [],
    revision: 2, finished: false, adventureFormat: 'long_lived',
  };
  await page.route('**/api/sessions', route => route.fulfill({ json: [adventure] }));
  await page.route('**/api/session/plan/dm-prep', route => route.fulfill({ json: adventure }));
  await page.route('**/api/session/plan', route => route.fulfill({ json: adventure }));
  await page.goto('/');
  await page.getByRole('button', { name: 'Options for The Bells' }).click();
  await page.getByRole('menuitem', { name: 'Edit' }).click();
  const dialog = page.getByRole('heading', { name: 'Edit Adventure - The Bells' });
  await expect(dialog).toBeVisible();
  await expect(page.getByPlaceholder('Lore, villains, locations, plot hooks...')).toHaveCount(0);
  const edit = page.getByRole('button', { name: 'Edit the plan' });
  await edit.click();
  await expect(page).toHaveURL(/\/session\/plan\/edit-campaign$/);
  await expect(page.getByText('The basics', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeVisible();
  await edit.click();
  for (let step = 0; step < 9; step++) {
    await page.getByRole('button', { name: /^(Next|Skip)$/ }).click();
  }
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(dialog).toBeVisible();
});
