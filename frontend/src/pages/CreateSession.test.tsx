import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { installMockLocalStorage } from '../test/mockLocalStorage';
import { NEW_SESSION_TUTORIAL_KEY } from '../hooks/useSetupTutorial';
import { wizardStorageKey } from '../campaignWizard/wizardAnswers';
import { CreateSession } from './CreateSession';

const mocks = vi.hoisted(() => ({
  apiFetch: vi.fn(),
  auth: { user: { email: 'hero@example.com', namespaceId: 'ns-a', deviceSession: false } } as Record<string, unknown>,
}));

vi.mock('../lib/eventStream', () => ({ openEventStream: () => () => undefined }));
vi.mock('../lib/api', () => ({
  apiFetch: mocks.apiFetch,
  imgSrc: (url: string | null | undefined) => url ?? '/images/default_scene.webp',
}));
vi.mock('../contexts/AuthContext', () => ({ useAuth: () => mocks.auth }));
vi.mock('../components/SiteHeader', () => ({ SiteHeader: () => null }));
vi.mock('../components/DmFooter', () => ({ DmFooter: () => null }));

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

const CHECK = { sections: ['PREMISE', 'VILLAIN'], hasSeedBlock: false, seeds: [], skippedSeeds: [], gates: [], warnings: [] };

const renderWizard = () => render(
  <MemoryRouter initialEntries={['/create-session']}>
    <Routes>
      <Route path="/" element={<p>home page</p>} />
      <Route path="/create-session" element={<CreateSession />} />
      <Route path="/session/:id/assembly" element={<p>assembly page</p>} />
      <Route path="/session/:id" element={<p>game page</p>} />
    </Routes>
  </MemoryRouter>,
);

const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const createBody = () => {
  const call = mocks.apiFetch.mock.calls.find(([path]) => path === '/session/create');
  return JSON.parse(call![1].body as string) as Record<string, unknown>;
};

beforeEach(() => {
  installMockLocalStorage();
  localStorage.setItem(NEW_SESSION_TUTORIAL_KEY, '1');
  vi.clearAllMocks();
  mocks.apiFetch.mockImplementation((path: string) => Promise.resolve(
    path === '/dm-prep/check' ? json(CHECK) : json({ id: 'adv-1' }),
  ));
});

describe('CreateSession campaign wizard', () => {
  it('rolls the bones and opens the ready adventure', async () => {
    mocks.apiFetch.mockImplementation(async (path: string) => path.endsWith('/history') ? json([{}]) : json({ id: 'rolled' }));
    renderWizard();
    expect(screen.getByRole('link', { name: 'Manage templates' })).toHaveAttribute('href', '/templates');
    click(/Roll the Bones/);
    expect(await screen.findByText('game page')).toBeInTheDocument();
    expect(mocks.apiFetch).toHaveBeenCalledWith('/session/instant-start', { method: 'POST' });
  });

  it('reports the same failed quick start as Home', async () => {
    mocks.apiFetch.mockImplementation(async () => json({}, 500));
    renderWizard();
    click(/Roll the Bones/);
    expect(await screen.findByRole('alert')).toHaveTextContent("The DM couldn't start an adventure. Try again in a moment.");
  });

  it('Apprentice with only an idea creates a one-evening adventure without DM Prep', async () => {
    renderWizard();
    click(/^Apprentice/);
    click('Next');
    fireEvent.change(screen.getByLabelText('Adventure idea'), { target: { value: 'A moonlit candy forest' } });
    click('Next');
    click('Next');
    click('Next');
    expect(screen.getByText('One evening or a long-lived world?')).toBeTruthy();
    click('Next');
    expect(screen.getByText('Who are the heroes?')).toBeTruthy();
    click('Next');
    expect(screen.getByText('A moonlit candy forest')).toBeTruthy();
    expect(screen.getByText('Made on Assemble Heroes')).toBeTruthy();
    expect(screen.queryByLabelText('DM Prep')).toBeNull();
    click('Create adventure');
    expect(await screen.findByText('assembly page')).toBeTruthy();
    expect(createBody()).toEqual({ worldDescription: 'A moonlit candy forest', difficulty: 'normal', gameMode: 'balanced', adventureFormat: 'one_evening' });
    expect(localStorage.getItem(wizardStorageKey('ns-a'))).toBeNull();
  });

  it('Apprentice keeps a long-lived length', async () => {
    renderWizard();
    click('Next');
    click('Next');
    click(/^Hard/);
    click('Next');
    click(/^Fast/);
    click('Next');
    click(/^Long-lived world/);
    click('Next');
    click('Next');
    click('Create adventure');
    await screen.findByText('assembly page');
    expect(createBody()).toMatchObject({ difficulty: 'hard', gameMode: 'fast', adventureFormat: 'long_lived' });
    expect(createBody()).not.toHaveProperty('dmPrep');
  });

  it('Grognard skips every story step, checks the DM Prep and sends long_lived', async () => {
    renderWizard();
    click(/^Grognard/);
    click('Next');
    expect(screen.getByText('The basics')).toBeTruthy();
    click('Next');
    for (let i = 0; i < 8; i++) {
      click('Skip');
    }
    expect((screen.getByLabelText('DM Prep') as HTMLTextAreaElement).value).toBe('');
    fireEvent.change(screen.getByLabelText('DM Prep'), { target: { value: 'PREMISE: bells.\nVILLAIN: Clangor.' } });
    expect(await screen.findByText('PREMISE, VILLAIN', {}, { timeout: 2000 })).toBeTruthy();
    expect(mocks.apiFetch).toHaveBeenCalledWith('/dm-prep/check', expect.objectContaining({
      body: JSON.stringify({ dmPrep: 'PREMISE: bells.\nVILLAIN: Clangor.', adventureFormat: 'long_lived' }),
    }));
    click('Create adventure');
    await screen.findByText('assembly page');
    expect(createBody()).toEqual({ worldDescription: '', difficulty: 'normal', gameMode: 'balanced', adventureFormat: 'long_lived', dmPrep: 'PREMISE: bells.\nVILLAIN: Clangor.' });
  });

  it('Grognard with every story step skipped sends no DM Prep, so the AI writes it', async () => {
    renderWizard();
    click(/^Grognard/);
    click('Next');
    click('Next');
    for (let i = 0; i < 8; i++) {
      click('Skip');
    }
    click('Create adventure');
    await screen.findByText('assembly page');
    expect(createBody()).toEqual({ worldDescription: '', difficulty: 'normal', gameMode: 'balanced', adventureFormat: 'long_lived' });
  });

  it('Grognard builds the DM Prep from the story steps, some skipped', async () => {
    renderWizard();
    click(/^Grognard/);
    click('Next');
    fireEvent.change(screen.getByLabelText('Adventure idea'), { target: { value: 'The bells of Tinkerdale are gone.' } });
    click('Next');
    expect(screen.getByText('The world and its tone')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Tone'), { target: { value: 'Silly and cozy.' } });
    click('Next');
    fireEvent.change(screen.getByLabelText('Villain'), { target: { value: 'Clangor, a lonely dragon.' } });
    click('Next');
    click('Skip');
    click('Add a place');
    click('Add a place');
    fireEvent.change(screen.getByLabelText('Place 1 name'), { target: { value: 'Willow Market' } });
    fireEvent.change(screen.getByLabelText('Place 1 description'), { target: { value: 'a busy square' } });
    fireEvent.change(screen.getByLabelText('Place 2 name'), { target: { value: 'Ember Spire' } });
    fireEvent.change(screen.getByLabelText('Place 2 level'), { target: { value: '7' } });
    click('Next');
    click('Skip');
    fireEvent.change(screen.getByLabelText('Secrets'), { target: { value: 'The dragon wants an invitation.' } });
    click('Next');
    click('Skip');
    click('Skip');
    const brief = 'PREMISE: The bells of Tinkerdale are gone.\n\nTONE: Silly and cozy.\n\nVILLAIN: Clangor, a lonely dragon.\n\n'
      + 'LOCATIONS:\n- Willow Market: a busy square\n- Ember Spire (level 7+)\n\nSECRETS: The dragon wants an invitation.';
    expect((screen.getByLabelText('DM Prep') as HTMLTextAreaElement).value).toBe(brief);
    click('Create adventure');
    await screen.findByText('assembly page');
    expect(createBody()).toEqual({
      worldDescription: 'The bells of Tinkerdale are gone.', difficulty: 'normal', gameMode: 'balanced', adventureFormat: 'long_lived', dmPrep: brief,
    });
  });

  it('keeps an edited DM Prep through Back, Next and a reload, and can rebuild it', () => {
    const first = renderWizard();
    click(/^Grognard/);
    click('Next');
    click('Next');
    click('Skip');
    fireEvent.change(screen.getByLabelText('Villain'), { target: { value: 'Clangor' } });
    for (let i = 0; i < 7; i++) {
      click(i === 0 ? 'Next' : 'Skip');
    }
    const box = () => screen.getByLabelText('DM Prep') as HTMLTextAreaElement;
    expect(box().value).toBe('VILLAIN: Clangor');
    expect(screen.queryByRole('button', { name: 'Rebuild from my answers' })).toBeNull();
    fireEvent.change(box(), { target: { value: 'VILLAIN: Clangor the Loud' } });
    click('Back');
    click('Skip');
    expect(box().value).toBe('VILLAIN: Clangor the Loud');
    first.unmount();

    renderWizard();
    expect(box().value).toBe('VILLAIN: Clangor the Loud');
    click('Rebuild from my answers');
    expect(box().value).toBe('VILLAIN: Clangor');
    expect(screen.queryByRole('button', { name: 'Rebuild from my answers' })).toBeNull();
  });

  it('picks up where the player left off after a reload, and Start over clears it', () => {
    const first = renderWizard();
    click('Next');
    fireEvent.change(screen.getByLabelText('Adventure idea'), { target: { value: 'Toy kingdom' } });
    click('Next');
    first.unmount();

    renderWizard();
    expect(screen.getByText('How hard should it be?')).toBeTruthy();
    click('Back');
    expect((screen.getByLabelText('Adventure idea') as HTMLTextAreaElement).value).toBe('Toy kingdom');

    click('Start over');
    expect(screen.getByText('How do you want to start?')).toBeTruthy();
    click('Next');
    expect((screen.getByLabelText('Adventure idea') as HTMLTextAreaElement).value).toBe('');
  });

  it('on the flow choice, Back goes home and Start over is hidden until a flow is picked', () => {
    renderWizard();
    expect(screen.getByText('How do you want to start?')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Start over' })).toBeNull();
    click('Next');
    expect(screen.getByRole('button', { name: 'Start over' })).toBeTruthy();
    click('Back');
    expect(screen.queryByRole('button', { name: 'Start over' })).toBeNull();
    expect((screen.getByRole('button', { name: 'Back' }) as HTMLButtonElement).disabled).toBe(false);
    click('Back');
    expect(screen.getByText('home page')).toBeTruthy();
  });

  it('switching flows keeps what was typed', () => {
    renderWizard();
    click('Next');
    fireEvent.change(screen.getByLabelText('Adventure idea'), { target: { value: 'Sky pirates' } });
    click('Back');
    click(/^Grognard/);
    click('Next');
    expect((screen.getByLabelText('Adventure idea') as HTMLTextAreaElement).value).toBe('Sky pirates');
  });

  it('shows the server message when creating fails', async () => {
    mocks.apiFetch.mockImplementation(() => Promise.resolve(json({ error: 'session_limit', message: 'This realm has 20 adventures.' }, 403)));
    renderWizard();
    click('Next');
    for (let i = 0; i < 5; i++) {
      click('Next');
    }
    await act(async () => {
      click('Create adventure');
    });
    await waitFor(() => expect(screen.getByText('This realm has 20 adventures.')).toBeTruthy());
    expect(screen.queryByText('assembly page')).toBeNull();
  });

  it('falls back to the DM picture when a wizard picture is missing', () => {
    renderWizard();
    const pictures = Array.from(document.querySelectorAll('img'));
    expect(pictures.map(img => img.getAttribute('src'))).toEqual([
      '/images/campaign_wizard/header.webp',
      '/images/default_scene.webp',
      '/images/campaign_wizard/apprentice.webp',
      '/images/campaign_wizard/advanced.webp',
    ]);
    fireEvent.error(pictures[1]);
    expect(pictures[1].getAttribute('src')).toBe('/images/dm_thinking.webp');
  });

  describe('Save as template', () => {
    const toReview = (idea = '', villain = '') => {
      renderWizard();
      click(/^Grognard/);
      click('Next');
      fireEvent.change(screen.getByLabelText('Adventure idea'), { target: { value: idea } });
      click('Next');
      click('Skip');
      if (villain) {
        fireEvent.change(screen.getByLabelText('Villain'), { target: { value: villain } });
        click('Next');
      } else {
        click('Skip');
      }
      for (let i = 0; i < 6; i++) {
        click('Skip');
      }
    };
    const templateCall = () => mocks.apiFetch.mock.calls.find(([path, init]) => path === '/campaign-templates' && init?.method === 'POST');

    it('saves exactly what the review step shows, named after the villain, and creates nothing', async () => {
      toReview('The bells of Tinkerdale are gone.', 'Clangor, a lonely dragon.');
      fireEvent.change(screen.getByLabelText('DM Prep'), { target: { value: 'PREMISE: bells.\nVILLAIN: Clangor.' } });
      click('Save as template');
      const nameBox = screen.getByLabelText('Template name') as HTMLInputElement;
      expect(nameBox.value).toBe('Clangor');
      fireEvent.change(nameBox, { target: { value: 'Bells of Tinkerdale' } });
      fireEvent.keyDown(nameBox, { key: 'Enter' });
      click('Save template');
      expect(await screen.findByText('Saved as template "Bells of Tinkerdale".')).toBeTruthy();
      expect(JSON.parse(templateCall()![1].body as string)).toEqual({
        name: 'Bells of Tinkerdale',
        description: 'The bells of Tinkerdale are gone.',
        worldDescription: 'The bells of Tinkerdale are gone.',
        difficulty: 'normal',
        gameMode: 'balanced',
        dmPrep: 'PREMISE: bells.\nVILLAIN: Clangor.',
      });
      expect(mocks.apiFetch.mock.calls.some(([path]) => path === '/session/create')).toBe(false);
      expect(screen.queryByText('assembly page')).toBeNull();
    });

    it('cannot save with an empty DM Prep', () => {
      toReview();
      expect((screen.getByRole('button', { name: 'Save as template' }) as HTMLButtonElement).disabled).toBe(true);
    });

    it('shows the server message when the realm is full', async () => {
      mocks.apiFetch.mockImplementation((path: string) => Promise.resolve(
        path === '/campaign-templates'
          ? json({ error: 'template_limit_reached', message: 'This realm already has 50 templates.' }, 409)
          : json(CHECK),
      ));
      toReview('Moon key', '');
      fireEvent.change(screen.getByLabelText('DM Prep'), { target: { value: 'PREMISE: moon key.' } });
      click('Save as template');
      expect((screen.getByLabelText('Template name') as HTMLInputElement).value).toBe('Moon key');
      click('Save template');
      expect(await screen.findByText('This realm already has 50 templates.')).toBeTruthy();
    });
  });

  describe('From a template', () => {
    const SUMMARY = { id: 't1', name: 'Bells', description: 'A dragon took the bells.', encounterCount: 2, hasParty: false, revision: 0, createdAt: 1, updatedAt: 1 };
    const TEMPLATE = { ...SUMMARY, worldDescription: 'A village of bells', difficulty: 'hard', gameMode: 'fast', dmPrep: 'PREMISE: A dragon took the bells.\n\nVILLAIN: Clangor.', party: [] };
    beforeEach(() => {
      mocks.apiFetch.mockImplementation((path: string) => Promise.resolve(
        path === '/campaign-templates' ? json({ templates: [SUMMARY], limit: 50 })
          : path === '/campaign-templates/t1' ? json(TEMPLATE)
            : path === '/dm-prep/check' ? json(CHECK)
              : json({ id: 'adv-1' }),
      ));
    });
    const button = (name: string | RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement;
    const toPicker = async () => {
      renderWizard();
      fireEvent.click(await screen.findByRole('button', { name: /^From a template/ }));
      click('Next');
      expect(screen.getByText('Pick a template')).toBeTruthy();
    };

    it('shows no template card when the realm has none', async () => {
      mocks.apiFetch.mockImplementation(() => Promise.resolve(json({ templates: [], limit: 50 })));
      renderWizard();
      await waitFor(() => expect(mocks.apiFetch).toHaveBeenCalledWith('/campaign-templates'));
      expect(screen.queryByRole('button', { name: /^From a template/ })).toBeNull();
      fireEvent.keyDown(window, { key: '3' });
      expect(screen.getByRole('button', { name: /^Apprentice/ }).getAttribute('aria-pressed')).toBe('true');
    });

    it('says which templates come with a ready party', async () => {
      mocks.apiFetch.mockImplementation((path: string) => Promise.resolve(
        path === '/campaign-templates' ? json({ templates: [SUMMARY, { ...SUMMARY, id: 't2', name: 'Bells with friends', hasParty: true }], limit: 50 }) : json({}),
      ));
      await toPicker();
      expect(screen.getByText('2 prepared encounters, comes with a ready party')).toBeTruthy();
      expect(screen.getByText('2 prepared encounters')).toBeTruthy();
    });

    it('waits for a pick, then creates the adventure from the template as saved', async () => {
      await toPicker();
      expect(button('Create adventure').disabled).toBe(true);
      expect(button('Modify before creating').disabled).toBe(true);
      click(/^Bells/);
      expect(button('Create adventure').disabled).toBe(false);
      expect(button('Modify before creating').disabled).toBe(false);
      click('Create adventure');
      expect(await screen.findByText('assembly page')).toBeTruthy();
      expect(createBody()).toEqual({ adventureFormat: 'long_lived', templateId: 't1' });
    });

    it('Modify before creating fills the Grognard steps, Back returns to the picker, and creates with the changes', async () => {
      await toPicker();
      click(/^Bells/);
      click('Modify before creating');
      expect(await screen.findByText('The basics')).toBeTruthy();
      expect(screen.getByText('Grognard, from Bells: step 1 of 10')).toBeTruthy();
      expect((screen.getByLabelText('Adventure idea') as HTMLTextAreaElement).value).toBe('A village of bells');
      click('Back');
      expect(screen.getByText('Pick a template')).toBeTruthy();
      expect(screen.getByRole('button', { name: /^Bells/ }).getAttribute('aria-pressed')).toBe('true');
      click('Modify before creating');
      await screen.findByText('The basics');
      click('Next');
      click('Next');
      fireEvent.change(screen.getByLabelText('Villain'), { target: { value: 'Clangor, now friendly.' } });
      for (let i = 0; i < 7; i++) {
        click(/^(Next|Skip)$/);
      }
      const dmPrep = (screen.getByLabelText('DM Prep') as HTMLTextAreaElement).value;
      expect(dmPrep).toContain('VILLAIN: Clangor, now friendly.');
      expect(dmPrep.match(/A dragon took the bells/g)).toHaveLength(1);
      click('Create adventure');
      await screen.findByText('assembly page');
      expect(createBody()).toEqual({
        worldDescription: 'A village of bells', difficulty: 'hard', gameMode: 'fast', adventureFormat: 'long_lived', dmPrep, templateId: 't1',
      });
      expect(mocks.apiFetch.mock.calls.some(([path, init]) => String(path).startsWith('/campaign-templates/') && init?.method)).toBe(false);
    });

    it('3 picks the template card on the first screen', async () => {
      renderWizard();
      await screen.findByRole('button', { name: /^From a template/ });
      // The key handler reads pickFlow from a ref updated after render, so the card can show a
      // moment before "3" works. Pressing it again only selects the card again.
      await waitFor(() => {
        fireEvent.keyDown(window, { key: '3' });
        expect(screen.getByRole('button', { name: /^From a template/ }).getAttribute('aria-pressed')).toBe('true');
      });
    });
  });

  describe('Generate heroes for me', () => {
    const HEROES = [
      { name: 'Brakka', class: 'Fighter', species: 'Dwarf', quirk: 'Hums battle hymns', stats: { might: 5, magic: 1, mischief: 1 } },
      { name: 'Lumi', class: 'Cleric', species: 'Elf', quirk: 'Collects spoons', stats: { might: 2, magic: 4, mischief: 1 } },
    ];
    const REROLLED = [{ name: 'Quill', class: 'Rogue', species: 'Gnome', quirk: 'Talks to hats', stats: { might: 2, magic: 1, mischief: 5 } }];

    const toHeroes = () => {
      click('Next');
      for (let i = 0; i < 4; i++) {
        click('Next');
      }
      expect(screen.getByText('Who are the heroes?')).toBeTruthy();
    };

    beforeEach(() => {
      mocks.apiFetch.mockImplementation((path: string) => {
        if (path === '/characters/generated-party?size=3') {
          return Promise.resolve(json({ heroes: [...HEROES, REROLLED[0]] }));
        }
        if (path === '/characters/generated-party?size=2') {
          return Promise.resolve(json({ heroes: HEROES }));
        }
        if (path === '/characters/generated-party?size=1') {
          return Promise.resolve(json({ heroes: REROLLED }));
        }
        return Promise.resolve(json({ id: 'adv-1' }));
      });
    });

    const calledPath = (target: string) => mocks.apiFetch.mock.calls.some(([path]) => path === target);

    const toReviewWithParty = async () => {
      renderWizard();
      toHeroes();
      click(/^Generate heroes for me/);
      await screen.findByText('Quill');
      click('Next');
    };

    it('creates the adventure with the previewed party and starts it', async () => {
      renderWizard();
      toHeroes();
      click(/^Generate heroes for me/);
      expect(await screen.findByText('Quill')).toBeTruthy();
      click('2');
      expect(await screen.findByText('Brakka')).toBeTruthy();
      expect(screen.queryByText('Quill')).toBeNull();
      expect(screen.getByText('Dwarf Fighter')).toBeTruthy();
      click('Next');
      expect(screen.getByText('Brakka, Lumi')).toBeTruthy();
      click('Create and start');
      await screen.findByText('game page');
      const partyCall = mocks.apiFetch.mock.calls.find(([path]) => path === '/character/create-party');
      expect(JSON.parse(partyCall![1].body as string)).toEqual({ sessionId: 'adv-1', heroes: HEROES });
      expect(mocks.apiFetch).toHaveBeenCalledWith('/session/adv-1/start', { method: 'POST' });
      expect(localStorage.getItem(wizardStorageKey('ns-a'))).toBeNull();
    });

    it('adds an AI healer to the rolled family heroes, and removes it again (#376)', async () => {
      const HEALER = { name: 'Mossy', class: 'Cleric', species: 'Halfling', quirk: 'Hums lullabies', stats: { might: 1, magic: 4, mischief: 2 }, playedBy: 'ai', aiRole: 'healer' };
      mocks.apiFetch.mockImplementation((path: string) => {
        if (path === '/characters/generated-party?size=3') {
          return Promise.resolve(json({ heroes: [...HEROES, REROLLED[0]] }));
        }
        if (path === '/characters/generated-party?size=3&aiRole=healer') {
          return Promise.resolve(json({ heroes: [...HEROES, REROLLED[0], HEALER] }));
        }
        return Promise.resolve(json({ id: 'adv-1' }));
      });
      renderWizard();
      toHeroes();
      click(/^Generate heroes for me/);
      await screen.findByText('Quill');
      expect(screen.getByRole('button', { name: 'No AI hero' }).getAttribute('aria-pressed')).toBe('true');
      click('Add an AI healer');
      expect(await screen.findByText('Mossy')).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Add an AI healer' }).getAttribute('aria-pressed')).toBe('true');
      expect(screen.getAllByTestId('ai-hero-badge')).toHaveLength(1);
      // The family's rolled heroes stay as they were.
      expect(screen.getByText('Brakka')).toBeTruthy();
      click('Next');
      expect(screen.getByText('Brakka, Lumi, Quill, Mossy (AI healer)')).toBeTruthy();
      click('Back');
      click('No AI hero');
      expect(screen.queryByText('Mossy')).toBeNull();
      click('Next');
      click('Create and start');
      await screen.findByText('game page');
      const partyCall = mocks.apiFetch.mock.calls.find(([path]) => path === '/character/create-party');
      expect(JSON.parse(partyCall![1].body as string).heroes).toEqual([...HEROES, REROLLED[0]]);
    });

    it('Edit heroes first adds the party and opens Assemble Heroes without starting', async () => {
      await toReviewWithParty();
      click('Edit heroes first');
      await screen.findByText('assembly page');
      expect(calledPath('/character/create-party')).toBe(true);
      expect(calledPath('/session/adv-1/start')).toBe(false);
    });

    it('opens Assemble Heroes when starting fails', async () => {
      mocks.apiFetch.mockImplementation((path: string) => Promise.resolve(
        path.startsWith('/characters/generated-party')
          ? json({ heroes: [...HEROES, REROLLED[0]] })
          : path === '/session/adv-1/start' ? json({ error: 'rate_limit' }, 429) : json({ id: 'adv-1' }),
      ));
      await toReviewWithParty();
      click('Create and start');
      await screen.findByText('assembly page');
      expect(calledPath('/session/adv-1/start')).toBe(true);
    });

    it('opens Assemble Heroes without starting when adding the party fails', async () => {
      mocks.apiFetch.mockImplementation((path: string) => Promise.resolve(
        path.startsWith('/characters/generated-party')
          ? json({ heroes: [...HEROES, REROLLED[0]] })
          : path === '/character/create-party' ? json({}, 500) : json({ id: 'adv-1' }),
      ));
      await toReviewWithParty();
      click('Create and start');
      await screen.findByText('assembly page');
      expect(calledPath('/session/adv-1/start')).toBe(false);
    });

    it('rolls new heroes, and adds none after switching back to making our own', async () => {
      renderWizard();
      toHeroes();
      click(/^Generate heroes for me/);
      await screen.findByText('Quill');
      click('1');
      await waitFor(() => expect(screen.queryByText('Brakka')).toBeNull());
      click('Roll new heroes');
      await screen.findByText('Quill');
      click(/^We'll make our own/);
      click('Next');
      expect(screen.getByText('Made on Assemble Heroes')).toBeTruthy();
      click('Create adventure');
      await screen.findByText('assembly page');
      expect(mocks.apiFetch.mock.calls.some(([path]) => path === '/character/create-party')).toBe(false);
    });

    it('waits for a party before moving on, and can try again after a failure', async () => {
      let fail = true;
      mocks.apiFetch.mockImplementation((path: string) => Promise.resolve(
        path.startsWith('/characters/generated-party') && fail ? json({}, 500) : json({ heroes: HEROES }),
      ));
      renderWizard();
      toHeroes();
      click(/^Generate heroes for me/);
      expect(await screen.findByText('The heroes could not be rolled right now.')).toBeTruthy();
      expect((screen.getByRole('button', { name: 'Next' }) as HTMLButtonElement).disabled).toBe(true);
      fail = false;
      click('Roll heroes');
      expect(await screen.findByText('Brakka')).toBeTruthy();
      expect((screen.getByRole('button', { name: 'Next' }) as HTMLButtonElement).disabled).toBe(false);
    });
  });

  describe('Fill this in for me', () => {
    const DRAFT = { brief: 'PREMISE: Lost bells. The village of Tinkerdale hums.\nTONE: Grim and gloomy', seeds: null };
    const draftCalls = () => mocks.apiFetch.mock.calls.filter(([path]) => path === '/dm-prep/draft');
    const draftBody = (index = 0) => JSON.parse(draftCalls()[index][1].body as string) as Record<string, unknown>;
    const field = (label: string) => screen.getByLabelText(label) as HTMLTextAreaElement;
    const respondWith = (draft: Response | (() => Response)) => mocks.apiFetch.mockImplementation((path: string) => Promise.resolve(
      path === '/dm-prep/draft' ? (typeof draft === 'function' ? draft() : draft) : path === '/dm-prep/check' ? json(CHECK) : json({ id: 'adv-1' }),
    ));
    const openWorldStep = () => {
      renderWizard();
      click(/^Grognard/);
      click('Next');
      fireEvent.change(screen.getByLabelText('Adventure idea'), { target: { value: 'Lost bells' } });
      click('Next');
      fireEvent.change(field('Tone'), { target: { value: 'Cozy' } });
    };

    it('fills one step\'s empty fields and nothing else', async () => {
      respondWith(json(DRAFT));
      openWorldStep();
      expect(draftCalls()).toHaveLength(0);
      click('Fill this in for me');
      await waitFor(() => expect(field('The world').value).toBe('The village of Tinkerdale hums.'));
      expect(field('Tone').value).toBe('Cozy');
      expect(draftBody()).toMatchObject({ worldDescription: 'Lost bells', adventureFormat: 'long_lived', only: ['PREMISE'], answers: { TONE: 'Cozy' } });
      expect(screen.queryByRole('button', { name: 'Fill this in for me' })).toBeNull();
      click('Next');
      expect(field('Villain').value).toBe('');
    });

    it('fills everything skipped from the review, keeping what was written', async () => {
      localStorage.setItem(wizardStorageKey('ns-a'), JSON.stringify({ flow: 'advanced', step: 9, idea: 'Lost bells', story: { villain: 'Clangor' } }));
      respondWith(json({
        brief: 'PREMISE: The village of Tinkerdale.\nVILLAIN: Someone else\nLOCATIONS:\n- Willow Market: a busy square\n- Ember Spire (level 7+): the roost\nSECRETS: The dragon is lonely.',
        seeds: [{ name: 'Bridge Ambush', triggerHint: 'on the bridge', enemies: [{ name: 'Rust Rat', role: 'minion' }], areas: [] }],
      }));
      renderWizard();
      click('Fill in everything I skipped');
      const box = () => (screen.getByLabelText('DM Prep') as HTMLTextAreaElement).value;
      await waitFor(() => expect(box()).toContain('SECRETS: The dragon is lonely.'));
      expect(box()).toContain('PREMISE: Lost bells The village of Tinkerdale.');
      expect(box()).toContain('VILLAIN: Clangor');
      expect(box()).not.toContain('Someone else');
      expect(box()).toContain('- Ember Spire (level 7+): the roost');
      expect(screen.getByTestId('wizard-encounters').textContent).toContain('Bridge Ambush');
      expect(draftBody().only).not.toContain('VILLAIN');
      expect(draftBody().only).toContain('ENCOUNTER_SEEDS');
    });

    it('shows the realm energy message on a budget refusal and changes nothing', async () => {
      respondWith(json({ error: 'limit_reached', message: 'Daily limit reached.' }, 429));
      openWorldStep();
      const stored = localStorage.getItem(wizardStorageKey('ns-a'));
      click('Fill this in for me');
      expect((await screen.findByRole('alert')).textContent).toContain("Your party's adventure energy is spent for today.");
      expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
      expect(field('The world').value).toBe('');
      expect(field('Tone').value).toBe('Cozy');
      expect(localStorage.getItem(wizardStorageKey('ns-a'))).toBe(stored);
    });

    it('keeps the answers on a failure and can try again', async () => {
      let calls = 0;
      respondWith(() => {
        calls += 1;
        return calls === 1 ? json({ error: 'draft_failed', message: 'nope' }, 502) : json(DRAFT);
      });
      openWorldStep();
      click('Fill this in for me');
      expect((await screen.findByRole('alert')).textContent).toContain('Your answers are kept.');
      expect(field('The world').value).toBe('');
      await act(async () => {
        click('Try again');
      });
      await waitFor(() => expect(field('The world').value).toBe('The village of Tinkerdale hums.'));
      expect(screen.queryByRole('alert')).toBeNull();
      expect(draftCalls()).toHaveLength(2);
    });
  });
});


describe('CreateSession campaign wizard keys', () => {
  const key = (name: string, options: Record<string, unknown> = {}) =>
    fireEvent.keyDown(document.activeElement ?? document.body, { key: name, ...options });

  it('creates an adventure from the keyboard alone', async () => {
    renderWizard();
    key('1');
    expect(screen.getByRole('button', { name: /^Apprentice/ }).getAttribute('aria-pressed')).toBe('true');
    key('Enter');
    expect(document.activeElement?.textContent).toBe('What is the adventure about?');
    const idea = screen.getByLabelText('Adventure idea');
    fireEvent.change(idea, { target: { value: 'A moonlit candy forest' } });
    (idea as HTMLElement).focus();
    key('Enter');
    expect(screen.getByText('What is the adventure about?')).toBeTruthy();
    key('Enter', { ctrlKey: true });
    expect(document.activeElement?.textContent).toBe('How hard should it be?');
    key('Enter');
    key('Enter');
    key('Enter');
    expect(document.activeElement?.textContent).toBe('Who are the heroes?');
    key('Enter');
    expect(document.activeElement?.textContent).toBe('Ready to create');
    key('Enter');
    expect(await screen.findByText('assembly page')).toBeTruthy();
    expect(createBody()).toMatchObject({ worldDescription: 'A moonlit candy forest' });
  });

  it('2 picks Grognard, and only on the first screen', () => {
    renderWizard();
    key('2');
    expect(screen.getByRole('button', { name: /^Grognard/ }).getAttribute('aria-pressed')).toBe('true');
    key('Enter');
    expect(screen.getByText('The basics')).toBeTruthy();
    key('1');
    expect(screen.getByText('The basics')).toBeTruthy();
  });

  it('keeps Enter in the Other notes box and on buttons', () => {
    renderWizard();
    click(/^Grognard/);
    click('Next');
    click('Next');
    for (let i = 0; i < 8; i++) {
      click('Skip');
    }
    const notes = screen.getByLabelText('Other notes');
    notes.focus();
    key('Enter');
    screen.getByRole('button', { name: 'Back' }).focus();
    key('Enter');
    expect(screen.getByText('Ready to create')).toBeTruthy();
    expect(mocks.apiFetch).not.toHaveBeenCalledWith('/session/create', expect.anything());
  });

  it('moves focus to the step heading after Back', () => {
    renderWizard();
    click('Next');
    click('Next');
    click('Back');
    expect(document.activeElement?.textContent).toBe('What is the adventure about?');
  });
});
