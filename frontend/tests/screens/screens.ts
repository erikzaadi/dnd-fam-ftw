import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, type APIRequestContext, type Page } from '@playwright/test';
import {
  SESSIONS,
  enableSavingsMode,
  setupCarModeRoutes,
  waitForSessionReady,
} from '../helpers.ts';
import { OUT_DIR } from './output.ts';

// The screens a pull request can get pictures of, and the files that affect each one.
// pick-screens.mjs reads this map in plain Node, so imports here need their extension.

export type Screen = {
  // Lowercase letters, digits and hyphens: it becomes a file name.
  id: string;
  title: string;
  // Globs from the repository root.
  paths: string[];
  // A data-testid: also take a picture of just that element.
  crop?: string;
  // Instead of 1280, for something that is never that wide.
  wideWidth?: number;
  // Opens the screen and waits until it is ready. The page already has its size.
  setup: (page: Page, request: APIRequestContext) => Promise<void>;
};

const src = (...paths: string[]) => paths.map(path => `frontend/src/${path}`);

// Files every screen uses. They map to home and play only, not to the whole list.
const SHARED = [...src('index.css', 'App.tsx', 'components/SiteHeader.tsx'), 'packages/shared/**'];

const openAdventure = async (page: Page, request: APIRequestContext, sessionId: string): Promise<void> => {
  await enableSavingsMode(request, sessionId);
  await page.goto(`/session/${sessionId}`);
  await expect(page.getByLabel('Story narration')).toBeVisible();
  await waitForSessionReady(page);
  // The sound chip covers the party row until it is tapped, on every page load.
  await page.getByRole('button', { name: /Sound off/ }).click();
};

// On a phone the action dock and the encounter panel are in the Actions sheet.
const openActions = async (page: Page): Promise<void> => {
  if (page.viewportSize()!.width < 1280) {
    await page.getByRole('button', { name: 'Actions' }).click();
    await expect(page.getByRole('region', { name: 'Turn actions' })).toBeVisible();
  }
};

// The fixtures in backend/src/mcp/turnCardFixtures.ts. Listed here, so that this map also
// works with an older backend that lacks one.
export const TURN_CARDS = ['roll', 'combat', 'ai-hero', 'writing', 'more-coming', 'ended', 'two-turns'];

export const SCREENS: Screen[] = [
  {
    id: 'home',
    title: 'Home',
    paths: [...SHARED, ...src('pages/Home.tsx', 'components/{AccountMenu,DmFooter,MenuItem,SaveTemplateButton}.tsx')],
    crop: 'adventure-list',
    setup: async page => {
      // Seeding gives every adventure the time it ran, so the order would change between runs.
      await page.route('**/api/sessions', async route => {
        const response = await route.fetch();
        const sessions = await response.json() as { id: string }[];
        await route.fulfill({ response, json: sessions.sort((a, b) => a.id.localeCompare(b.id)) });
      });
      await page.goto('/');
      await expect(page.getByRole('button', { name: /New adventure/i }).first()).toBeVisible();
      await expect(page.getByText('Dragon Peak').filter({ visible: true }).first()).toBeVisible();
    },
  },
  {
    id: 'play',
    title: 'Play: action dock',
    paths: [...SHARED, ...src(
      'pages/Session.tsx',
      'components/game/{ActionDock,AdventurePanel,HelpSomeone,MobileActionsSheet,RealmUsageNotice,SpeechActionButton,StatIcon}.tsx',
      'lib/{game,hpColors,statColors}.ts',
    )],
    crop: 'action-dock',
    setup: async (page, request) => {
      await openAdventure(page, request, SESSIONS.mechanicsShowcase);
      await openActions(page);
    },
  },
  {
    id: 'play-story',
    title: 'Play: story',
    paths: src('components/NarrationTtsButton.tsx', 'components/game/{SceneBackground,StoryStage}.tsx', 'lib/useTypedText.ts'),
    crop: 'story-stage',
    setup: (page, request) => openAdventure(page, request, SESSIONS.standard),
  },
  {
    id: 'play-party',
    title: 'Play: party',
    paths: src('components/PartyBox.tsx', 'components/game/SessionHud.tsx', 'lib/hpColors.ts'),
    crop: 'party-box',
    setup: (page, request) => openAdventure(page, request, SESSIONS.characterPopup),
  },
  {
    id: 'play-combat',
    title: 'Play: a fight',
    paths: src('pages/Session.tsx', 'components/game/EncounterPanel.tsx', 'lib/encounters.ts'),
    crop: 'encounter-panel',
    setup: async (page, request) => {
      await openAdventure(page, request, SESSIONS.standard);
      await openActions(page);
      await page.getByTestId('encounter-panel').filter({ visible: true }).scrollIntoViewIfNeeded();
    },
  },
  {
    id: 'hero-popup',
    title: 'Hero popup',
    paths: src('components/{CharacterPopup,HeroPlayerPicker,ItemBonusBadge,ShareHeroPanel,TraitOfferPicker,TraitWhenLine}.tsx'),
    crop: 'hero-popup',
    setup: async (page, request) => {
      await openAdventure(page, request, SESSIONS.characterPopup);
      await page.getByAltText('Pipwick').first().click();
      const popup = page.getByRole('dialog', { name: 'Pipwick character details' });
      // The stat breakdown shows base and gear bonuses.
      await popup.locator('button').filter({ hasText: 'Mischief' }).click();
      await expect(popup.getByText('4 base')).toBeVisible();
    },
  },
  {
    id: 'level-up',
    title: 'Level-up celebration with a trait to pick',
    paths: src('components/game/LevelUpCelebration.tsx', 'components/{TraitOfferPicker,TraitWhenLine}.tsx'),
    crop: 'level-up-card',
    setup: async (page, request) => {
      // A level-up only shows when it arrives live, so the test sends the party update itself.
      await page.addInitScript(() => {
        const streams: { onmessage: ((e: MessageEvent) => void) | null }[] = [];
        window.EventSource = class {
          onmessage: ((e: MessageEvent) => void) | null = null;
          constructor() {
            streams.push(this);
          }
          close() {}
        } as unknown as typeof EventSource;
        window.addEventListener('test-party-update', event => {
          const data = JSON.stringify((event as CustomEvent).detail);
          streams.forEach(stream => stream.onmessage?.(new MessageEvent('message', { data })));
        });
      });
      await openAdventure(page, request, SESSIONS.levelUp);
      await page.evaluate(async id => {
        const session = await (await fetch(`/api/session/${id}`)).json();
        session.party[0].level = 3;
        session.party[0].traitOffer = { level: 3, options: [
          { name: 'Steady Nerves', description: 'Keeps calm when things get scary.', effect: { kind: 'story_perk' } },
          { name: 'Quick Feet', description: 'Always first to dodge, duck or dash.' },
          { name: 'Rallying Cry', description: 'A shout of courage that steadies every friend nearby.', support: true, effect: { kind: 'support', support: 'heal', target: 'ally', amount: 2 } },
        ] };
        window.dispatchEvent(new CustomEvent('test-party-update', { detail: { type: 'party_update', session } }));
      }, SESSIONS.levelUp);
      await expect(page.getByTestId('level-up-card').getByText('Choose a new trait')).toBeVisible();
    },
  },
  {
    id: 'inventory',
    title: 'Party gear',
    paths: src('components/game/{Inventory,TargetPicker}.tsx', 'components/ItemBonusBadge.tsx'),
    crop: 'inventory',
    setup: async (page, request) => {
      await openAdventure(page, request, SESSIONS.inventory);
      await openActions(page);
      await page.getByRole('button', { name: 'Show party gear' }).click();
      await expect(page.getByRole('heading', { name: /Treasure & Gear/i })).toBeVisible();
    },
  },
  {
    id: 'heroes-drawer',
    title: 'Heroes during play',
    paths: src('components/game/HeroesDrawer.tsx'),
    setup: async (page, request) => {
      await openAdventure(page, request, SESSIONS.standard);
      await page.getByRole('button', { name: 'Heroes', exact: true }).click();
      await expect(page.getByRole('dialog', { name: 'Heroes' }).getByText('Current Heroes')).toBeVisible();
    },
  },
  {
    id: 'chronicle',
    title: 'Chronicle',
    paths: src('components/game/ChronicleDrawer.tsx'),
    crop: 'chronicle-drawer',
    setup: async (page, request) => {
      await openAdventure(page, request, SESSIONS.chronicle);
      await page.keyboard.press('c');
      await expect(page.getByRole('heading', { name: 'Chronicle' })).toBeVisible();
    },
  },
  {
    id: 'create-session',
    title: 'New adventure',
    paths: src('pages/CreateSession.tsx', 'campaignWizard/**', 'components/campaignWizard/**', 'components/wizard/**'),
    setup: async page => {
      await page.goto('/create-session');
      await expect(page.getByText('How do you want to start?')).toBeVisible();
    },
  },
  {
    id: 'assembly',
    title: 'Assemble the party',
    paths: src('pages/CharacterAssembly.tsx', 'components/{CharacterImportModal,HeroPlayerPicker}.tsx'),
    setup: async page => {
      await page.goto(`/session/${SESSIONS.standard}/assembly`);
      await expect(page.getByText('Current Heroes')).toBeVisible();
    },
  },
  {
    id: 'hero-form',
    title: 'Create a hero',
    paths: src('pages/CharacterAssembly.tsx', 'components/{CharacterForm,HeroPlayerPicker,RangeSlider}.tsx'),
    setup: async page => {
      await page.goto(`/session/${SESSIONS.standard}/assembly`);
      await page.getByRole('button', { name: '+ Add Another Hero' }).click();
      await expect(page.getByRole('heading', { name: 'Create New Hero' })).toBeVisible();
      // The click scrolled the page behind the form, by an amount that depends on what had loaded.
      await page.evaluate(() => document.querySelectorAll('*').forEach(element => element.scrollTo(0, 0)));
      await page.locator('[data-tutorial="preset-chooser"] button').first().click();
      await page.fill('input[name="name"]', 'Mira Toadwhisper');
    },
  },
  {
    id: 'recap',
    title: 'Recap',
    paths: src('pages/SessionRecap.tsx', 'components/ShareStoryPanel.tsx'),
    setup: async (page, request) => {
      await enableSavingsMode(request, SESSIONS.standard);
      await page.goto(`/session/${SESSIONS.standard}/recap`);
      await expect(page.getByText('How would you like to catch up?')).toBeVisible();
    },
  },
  {
    id: 'car',
    title: 'Car mode',
    paths: src('pages/CarMode.tsx', 'session/car/**'),
    setup: async page => {
      await page.addInitScript(() => {
        localStorage.setItem('dnd-tts-settings', JSON.stringify({ enabled: true }));
        localStorage.setItem('dnd-stt-settings', JSON.stringify({ enabled: true }));
      });
      await setupCarModeRoutes(page, 'screens-car-mode');
      await page.goto('/session/screens-car-mode/car');
      await expect(page.getByText('PAUSED', { exact: true })).toBeVisible();
    },
  },
  {
    id: 'terminal',
    title: 'Terminal mode',
    paths: src('pages/TerminalMode.tsx'),
    setup: async (page, request) => {
      await enableSavingsMode(request, SESSIONS.standard);
      await page.goto(`/session/${SESSIONS.standard}/terminal`);
      await expect(page.getByText('Adventure Shell Ready', { exact: false })).toBeVisible();
    },
  },
  {
    id: 'settings',
    title: 'Settings',
    paths: src('pages/Settings.tsx', 'components/{RangeSlider,YourRealm}.tsx', 'tts/ttsVoiceCatalog.ts'),
    setup: async page => {
      await page.goto('/settings');
      await expect(page.locator('h2').first()).toBeVisible();
    },
  },
  {
    id: 'settings-sfx',
    title: 'Settings: sound effects',
    paths: src('pages/Settings.tsx', 'audio/audioTypes.ts'),
    setup: async page => {
      await page.addInitScript(() => localStorage.setItem('dnd-audio-settings', JSON.stringify({ enabled: true })));
      await page.goto('/settings');
      await page.getByRole('button', { name: 'SFX', exact: true }).click();
      await page.getByText('Silly Mode').scrollIntoViewIfNeeded();
    },
  },
  {
    id: 'how-to-play',
    title: 'How to play',
    paths: src('pages/HowToPlay.tsx'),
    setup: async page => {
      await page.goto('/how-to-play');
      await expect(page.getByRole('heading', { name: 'How to Play' })).toBeVisible();
    },
  },
  ...TURN_CARDS.map((name): Screen => ({
    id: `mcp-turn-card-${name}`,
    title: `MCP turn card: ${name}, light and dark`,
    paths: ['backend/src/mcp/{turnCard,turnCardFixtures}.ts', 'backend/src/scripts/turnCardPreview.ts'],
    // About the width of a chat panel.
    wideWidth: 420,
    setup: async page => {
      const errors: string[] = [];
      page.on('pageerror', error => errors.push(error.message));
      page.on('console', message => message.type() === 'error' && errors.push(message.text()));
      // Written by globalSetup.ts.
      await page.goto(pathToFileURL(path.join(OUT_DIR, 'turn-cards', `${name}.html`)).href);
      expect(errors).toEqual([]);
      await expect(page.locator('main:empty')).toHaveCount(0);
    },
  })),
];
