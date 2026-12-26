import { expect, test } from '@playwright/test';
import { openSeedSession, suppressFirstRunOverlays } from './helpers';

test('editing in Heroes refreshes the party bar without leaving play', async ({ page }) => {
  await suppressFirstRunOverlays(page);
  let renamed = '';
  await page.route('**/api/session/seed-session-3', async route => {
    const response = await route.fetch();
    const session = await response.json();
    if (renamed) {
      session.party[0].name = renamed;
    }
    await route.fulfill({ response, json: session });
  });
  await page.route('**/api/character/*', async route => {
    if (route.request().method() !== 'PUT') {
      return route.continue();
    }
    renamed = route.request().postDataJSON().characterData.name;
    await route.fulfill({ json: { success: true } });
  });
  await openSeedSession(page, 'seed-session-3');
  const party = page.locator('[data-tutorial="party-box"]');
  await party.getByRole('button', { name: 'Heroes' }).click();
  const drawer = page.getByRole('dialog', { name: 'Heroes' });
  await drawer.getByText('✎').first().click();
  await drawer.locator('input[name=name]').fill('Moonleaf');
  await drawer.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(drawer.getByText('Moonleaf')).toBeVisible();
  await drawer.getByText('Close heroes').click();
  await expect(party.getByRole('button', { name: /Moonleaf/ })).toBeVisible();
  await expect(page).toHaveURL(/\/session\/seed-session-3$/);
  await page.getByRole('button', { name: '⚙' }).click();
  await page.locator('[data-tutorial="top-controls"]').getByRole('button', { name: 'Heroes' }).click();
  await expect(drawer).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(drawer).toBeHidden();
});
