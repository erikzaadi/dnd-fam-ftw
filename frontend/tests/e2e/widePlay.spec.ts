import { test, expect } from '@playwright/test';
import { openSeedSession, suppressFirstRunOverlays } from './helpers';

test('wide play screen gives the action column a third of the grid', async ({ page }) => {
  await page.setViewportSize({ width: 1920, height: 1080 });
  await suppressFirstRunOverlays(page);
  await openSeedSession(page, 'seed-session-1');
  const column = page.locator('[data-tutorial="action-dock"]');
  await expect(column).toBeVisible();
  expect((await column.boundingBox())?.width).toBeCloseTo((1920 - 32) * 0.34, 0);
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(column).toHaveCSS('width', '520px');
});
