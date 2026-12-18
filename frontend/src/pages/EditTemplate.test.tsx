import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CampaignTemplate } from '@dnd-fam-ftw/shared';
import { installMockLocalStorage } from '../test/mockLocalStorage';
import { NEW_SESSION_TUTORIAL_KEY } from '../hooks/useSetupTutorial';
import { wizardStorageKey } from '../campaignWizard/wizardAnswers';
import { EditTemplate } from './EditTemplate';

const mocks = vi.hoisted(() => ({
  apiFetch: vi.fn(),
  auth: { user: { email: 'hero@example.com', namespaceId: 'ns-a', deviceSession: false } } as Record<string, unknown>,
}));

vi.mock('../lib/api', () => ({
  apiFetch: mocks.apiFetch,
  imgSrc: (url: string | null | undefined) => url ?? '/images/default_scene.webp',
}));
vi.mock('../contexts/AuthContext', () => ({ useAuth: () => mocks.auth }));
vi.mock('../components/SiteHeader', () => ({ SiteHeader: () => null }));
vi.mock('../components/DmFooter', () => ({ DmFooter: () => null }));

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

const BRIEF = 'PREMISE: The bells of Tinkerdale are gone.\n\nVILLAIN: Clangor, a lonely dragon.';
const CHECK = { sections: ['PREMISE', 'VILLAIN'], hasSeedBlock: false, seeds: [], skippedSeeds: [], gates: [], warnings: [] };

const TEMPLATE: CampaignTemplate = {
  id: 't1', name: 'Bells of Tinkerdale', description: 'A dragon took the bells.', encounterCount: 0, hasParty: false,
  revision: 3, createdAt: 1, updatedAt: 1, worldDescription: 'Tinkerdale', difficulty: 'hard', gameMode: 'fast', dmPrep: BRIEF, party: [],
};

const serve = (save: Response = json(TEMPLATE), template: CampaignTemplate = TEMPLATE) => {
  mocks.apiFetch.mockImplementation((path: string, init?: RequestInit) => {
    if (path === '/campaign-templates/t1' && init?.method === 'PATCH') {
      return Promise.resolve(save);
    }
    if (path === '/campaign-templates/t1') {
      return Promise.resolve(json(template));
    }
    if (path === '/dm-prep/check') {
      return Promise.resolve(json(CHECK));
    }
    return Promise.resolve(json({}, 404));
  });
};

const renderEdit = () => render(
  <MemoryRouter initialEntries={['/templates/t1/edit']}>
    <Routes>
      <Route path="/templates/:id/edit" element={<EditTemplate />} />
      <Route path="/templates" element={<p>templates page</p>} />
    </Routes>
  </MemoryRouter>,
);

const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));

const toReview = () => {
  click('Next');
  for (let i = 0; i < 8; i++) {
    click(screen.queryByRole('button', { name: 'Skip' }) ? 'Skip' : 'Next');
  }
};

const patchBody = () => {
  const call = mocks.apiFetch.mock.calls.find(([path, init]) => path === '/campaign-templates/t1' && (init as RequestInit | undefined)?.method === 'PATCH');
  return JSON.parse(call![1].body as string) as Record<string, unknown>;
};

beforeEach(() => {
  installMockLocalStorage();
  localStorage.setItem(NEW_SESSION_TUTORIAL_KEY, '1');
  vi.clearAllMocks();
  mocks.auth.user = { email: 'hero@example.com', namespaceId: 'ns-a', deviceSession: false };
});

describe('EditTemplate', () => {
  it('opens the template in the wizard and saves it back to the template only', async () => {
    serve();
    renderEdit();
    expect(await screen.findByText('The basics')).toBeTruthy();
    expect(screen.getByText(/^Bells of Tinkerdale: step 1/)).toBeTruthy();
    expect(screen.getByText(/never into adventures already started from it/)).toBeTruthy();
    expect((screen.getByLabelText('Adventure idea') as HTMLTextAreaElement).value).toBe('Tinkerdale');
    click(/^Normal/);
    toReview();
    expect(screen.queryByRole('button', { name: 'Save as template' })).toBeNull();
    click('Save changes');
    expect(await screen.findByText('templates page')).toBeTruthy();
    expect(patchBody()).toEqual({ difficulty: 'normal', gameMode: 'fast', worldDescription: 'Tinkerdale', expectedRevision: 3 });
    expect(mocks.apiFetch.mock.calls.some(([path]) => String(path).startsWith('/session/'))).toBe(false);
    expect(localStorage.getItem(wizardStorageKey('ns-a'))).toBeNull();
  });

  it('chooses who plays each hero of the ready party on Review (#376)', async () => {
    const withParty: CampaignTemplate = {
      ...TEMPLATE,
      hasParty: true,
      party: [
        { name: 'Pip', class: 'Rogue', species: 'Halfling', quirk: 'Always hungry', stats: { might: 2, magic: 1, mischief: 4 } },
        { name: 'Zara', class: 'Wizard', species: 'Elf', quirk: 'Talks to books', stats: { might: 1, magic: 5, mischief: 2 }, playedBy: 'ai', aiRole: 'healer' },
      ],
    };
    serve(json(withParty), withParty);
    renderEdit();
    await screen.findByText('The basics');
    toReview();
    const panel = screen.getByTestId('template-party-players');
    expect(panel.textContent).toContain('Pip');
    expect(screen.getAllByTestId('ai-hero-badge')).toHaveLength(1);
    // Zara's picker is the second; switch her to tank.
    fireEvent.click(screen.getAllByRole('radio', { name: /Tank/ })[0]);
    click('Save changes');
    expect(await screen.findByText('templates page')).toBeTruthy();
    expect(patchBody().partyPlayers).toEqual([{ playedBy: 'family' }, { playedBy: 'ai', aiRole: 'tank' }]);
  });

  it('leaves the ready party out of the save when nobody changed who plays it', async () => {
    const withParty: CampaignTemplate = {
      ...TEMPLATE,
      hasParty: true,
      party: [{ name: 'Pip', class: 'Rogue', species: 'Halfling', quirk: 'Always hungry', stats: { might: 2, magic: 1, mischief: 4 } }],
    };
    serve(json(withParty), withParty);
    renderEdit();
    await screen.findByText('The basics');
    toReview();
    expect(screen.getByTestId('template-party-players')).toBeTruthy();
    click('Save changes');
    expect(await screen.findByText('templates page')).toBeTruthy();
    expect(patchBody()).not.toHaveProperty('partyPlayers');
  });

  it('shows the server message when the template changed meanwhile', async () => {
    serve(json({ error: 'stale_revision', message: 'This template changed since you opened it. Load the latest version and try again.' }, 409));
    renderEdit();
    await screen.findByText('The basics');
    toReview();
    click('Save changes');
    expect(await screen.findByText('This template changed since you opened it. Load the latest version and try again.')).toBeTruthy();
    expect(screen.queryByText('templates page')).toBeNull();
  });

  it('Cancel goes back to the templates', async () => {
    serve();
    renderEdit();
    await screen.findByText('The basics');
    click('Cancel');
    expect(await screen.findByText('templates page')).toBeTruthy();
  });

  it('says so when the template is gone, and does not open on a TV', async () => {
    mocks.apiFetch.mockResolvedValue(json({ error: 'not_found', message: 'That campaign template does not exist in this realm.' }, 404));
    const { unmount } = renderEdit();
    expect(await screen.findByText('That campaign template does not exist in this realm.')).toBeTruthy();
    unmount();
    serve();
    mocks.auth.user = { email: 'tv@example.com', namespaceId: 'ns-a', deviceSession: true };
    renderEdit();
    expect(await screen.findByText('Templates can be changed from a phone or computer, not from a TV.')).toBeTruthy();
  });
});
