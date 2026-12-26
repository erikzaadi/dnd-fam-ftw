import { expect, test, type APIRequestContext } from '@playwright/test';
import { MOCK_NARRATION_MARKER, getSessionTurn, openSeedSession } from './helpers';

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

// Hands Solara to the AI as the party's healer.
async function makeAiHealer(request: APIRequestContext): Promise<string> {
  const response = await request.get(`/api/session/${SESSION_ID}`);
  expect(response.ok()).toBe(true);
  const session = await response.json() as { party: SeedHero[] };
  const hero = session.party.find(member => member.id === AI_HERO_ID);
  expect(hero).toBeTruthy();
  const { name, class: heroClass, species, quirk, stats } = hero!;
  const edit = await request.put(`/api/character/${AI_HERO_ID}`, {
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
  await expect(page.getByText(MOCK_NARRATION_MARKER).first()).toBeVisible({ timeout: 30_000 });

  // The AI hero is up: the dock gives way to its panel, which counts once the scene has typed out.
  const panel = page.getByTestId('ai-hero-turn-panel');
  await expect(panel).toBeVisible({ timeout: 30_000 });
  await expect(panel.getByText(`${aiHeroName} is up, acting in`)).toBeVisible({ timeout: 30_000 });
  await expect(panel.getByRole('button', { name: `I'll play ${aiHeroName} this turn` })).toBeVisible();

  // Nobody takes over: the AI hero plays, and the next family hero gets the normal dock.
  await expect.poll(() => getSessionTurn(request, SESSION_ID), { timeout: 45_000 }).toBe(beforeTurn + 2);
  await expect(panel).toHaveCount(0, { timeout: 30_000 });
  await expect(page.getByText('What do you try?', { exact: true })).toBeVisible({ timeout: 30_000 });
});
