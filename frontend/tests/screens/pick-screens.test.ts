import { describe, expect, it } from 'vitest';
import { MAX_SCREENS, pickScreens } from './pick-screens.mjs';
import { turnCardFixtures } from '../../../backend/src/mcp/turnCardFixtures.ts';
import { SCREENS, TURN_CARDS } from './screens.ts';

const pick = (paths: string[], body?: string) => pickScreens(paths, body).ids;

describe('pickScreens', () => {
  it('matches changed files against each screen\'s globs', () => {
    expect(pick(['frontend/src/pages/Home.tsx'])).toEqual(['home']);
    expect(pick(['frontend/src/components/campaignWizard/HeroesStep.tsx'])).toEqual(['create-session']);
    expect(pick(['frontend/src/components/game/ActionDock.tsx', 'README.md'])).toEqual(['play']);
    expect(pick(['backend/src/services/gameEngine.ts'])).toEqual([]);
  });

  it('maps shared files to home and play only', () => {
    expect(pick(['frontend/src/index.css'])).toEqual(['home', 'play']);
    expect(pick(['packages/shared/src/types.ts'])).toEqual(['home', 'play']);
  });

  it('adds the known ids of a Screens line and ignores the rest', () => {
    expect(pick(['frontend/src/pages/Home.tsx'], 'Closes #1\n\nScreens: Car, nope, $(rm)\n')).toEqual(['home', 'car']);
    expect(pick([], 'It says Screens: car in a sentence')).toEqual([]);
  });

  it('picks nothing for none, but not when only the template\'s comment says so', () => {
    expect(pick(['frontend/src/pages/Home.tsx'], 'Screens: none')).toEqual([]);
    expect(pick(['frontend/src/pages/Home.tsx'], '<!--\nScreens: none\n-->')).toEqual(['home']);
  });

  it('keeps the first 8 in map order and counts the rest', () => {
    const { ids, dropped } = pickScreens([], `Screens: ${SCREENS.map(screen => screen.id).reverse().join(', ')}`);
    expect(ids).toEqual(SCREENS.slice(0, MAX_SCREENS).map(screen => screen.id));
    expect(dropped).toBe(SCREENS.length - MAX_SCREENS);
  });

  it('has a screen for every turn card fixture', () => {
    expect(TURN_CARDS).toEqual(Object.keys(turnCardFixtures));
    expect(pick(['backend/src/mcp/turnCard.ts'])).toHaveLength(TURN_CARDS.length);
  });

  it('has file-name-safe, unique ids', () => {
    const ids = SCREENS.map(screen => screen.id);
    expect(new Set(ids).size).toBe(ids.length);
    ids.forEach(id => expect(id).toMatch(/^[a-z0-9-]+$/));
  });
});
