import { expect, test } from '@playwright/test';
import { suppressFirstRunOverlays } from './helpers';

test('Continue promotes the first live adventure once and gets arrow focus', async ({ page }) => {
  await suppressFirstRunOverlays(page);
  const sessions = [
    { id: 'fallen', displayName: 'Lost', gameOver: true, party: [] },
    { id: 'ended', displayName: 'Done', adventureStatus: 'completed', party: [] },
    { id: 'next', displayName: 'Forest', activeHeroName: 'Zara', party: [] },
    { id: 'older', displayName: 'Lake', party: [] },
  ];
  await page.route('**/api/sessions', route => route.fulfill({ json: sessions }));
  await page.goto('/');
  const card = page.getByRole('region', { name: 'Continue' });
  await expect(card.getByText("Zara's turn")).toBeVisible();
  await expect(page.getByText('Forest')).toHaveCount(1);
  await page.keyboard.press('ArrowRight');
  await expect(card.getByRole('button', { name: 'Play' })).toBeFocused();
  sessions.splice(2);
  await page.reload();
  await expect(page.getByText('Lost')).toBeVisible();
  await expect(card).toHaveCount(0);
});
