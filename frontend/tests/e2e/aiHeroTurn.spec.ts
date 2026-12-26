import { expect, test, type APIRequestContext } from '@playwright/test';
import { MOCK_NARRATION_MARKER, dismissOriginView, getSessionTurn, openSeedSession } from './helpers';

// Dragon Peak: Vex (family) is up, then Solara, then Grimble. No other e2e test plays it.
const SESSION_ID = 'seed-session-2';
const AI_HERO_ID = 'seed-s2-c2';

interface SeedHero {
  id: string;
  name: string;
  class: string;
  species: string;
  quirk: string;
  stats: { might: number; magic: number; mischief: number };
}

// Hands a hero (Solara, or whoever is up) to the AI as the party's healer.
async function makeAiHealer(request: APIRequestContext, who: 'solara' | 'active' = 'solara'): Promise<string> {
  const response = await request.get(`/api/session/${SESSION_ID}`);
  expect(response.ok()).toBe(true);
  const session = await response.json() as { party: SeedHero[]; activeCharacterId: string };
  const heroId = who === 'active' ? session.activeCharacterId : AI_HERO_ID;
  const hero = session.party.find(member => member.id === heroId);
  expect(hero).toBeTruthy();
  const { name, class: heroClass, species, quirk, stats } = hero!;
  const edit = await request.put(`/api/character/${heroId}`, {
    data: { sessionId: SESSION_ID, characterData: { name, class: heroClass, species, quirk, stats, playedBy: 'ai', aiRole: 'healer' } },
  });
  expect(edit.ok()).toBe(true);
  return name;
}

// A family turn, then the AI healer's turn after its countdown, then the next family hero (#443).
test('an AI hero takes its turn after a countdown', async ({ page, request }) => {
  const aiHeroName = await makeAiHealer(request);
  const beforeTurn = await getSessionTurn(request, SESSION_ID);

  await openSeedSession(page, SESSION_ID);
  await page.getByLabel('What do you try?').fill('I scout the cultist stronghold from the rocks');
  await page.getByRole('button', { name: /UNLEASH/i }).click();
  const heroes = page.locator('[data-tutorial="party-box"]').getByRole('button', { name: 'Heroes' });
  await expect(heroes).toBeDisabled({ timeout: 15_000 });
  await expect(page.getByText(MOCK_NARRATION_MARKER).first()).toBeVisible({ timeout: 30_000 });

  // The AI hero is up: the dock gives way to its panel, which counts once the scene has typed out.
  const panel = page.getByTestId('ai-hero-turn-panel');
  await expect(panel).toBeVisible({ timeout: 30_000 });
  await expect(panel.getByText(`${aiHeroName} is up, acting in`)).toBeVisible({ timeout: 30_000 });
  await expect(heroes).toBeDisabled();
  await expect(panel.getByRole('button', { name: `I'll play ${aiHeroName} this turn` })).toBeVisible();

  // Nobody takes over: the AI hero plays, and the next family hero gets the normal dock.
  await expect.poll(() => getSessionTurn(request, SESSION_ID), { timeout: 45_000 }).toBe(beforeTurn + 2);
  await expect(panel).toHaveCount(0, { timeout: 30_000 });
  await expect(page.getByText('What do you try?', { exact: true })).toBeVisible({ timeout: 30_000 });
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  // With the actions closed, a strip over the story shows who is up and both choices (#518).
  test('the AI hero\'s strip offers both choices with the actions closed', async ({ page, request }) => {
    const aiHeroName = await makeAiHealer(request, 'active');
    const beforeTurn = await getSessionTurn(request, SESSION_ID);
    await page.goto(`/session/${SESSION_ID}`);
    await dismissOriginView(page);

    const strip = page.getByTestId('ai-hero-turn-strip');
    await expect(strip.getByText(`${aiHeroName} acts in`)).toBeVisible({ timeout: 30_000 });
    await strip.getByRole('button', { name: `I'll play ${aiHeroName} this turn` }).click();
    await expect(strip).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Hide actions' })).toBeVisible();
    await expect(page.getByText('What do you try?', { exact: true }).first()).toBeVisible();
    expect(await getSessionTurn(request, SESSION_ID)).toBe(beforeTurn);

    // A reload forgets the take-over, so the AI hero is up again.
    await page.reload();
    await dismissOriginView(page);
    await strip.getByRole('button', { name: 'Act now' }).click();
    await expect(strip).toHaveCount(0);
    await expect.poll(() => getSessionTurn(request, SESSION_ID), { timeout: 30_000 }).toBe(beforeTurn + 1);
  });
});
