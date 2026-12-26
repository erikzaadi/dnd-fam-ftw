import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdventureDmPrepResponse } from '@dnd-fam-ftw/shared';
import { installMockLocalStorage } from '../test/mockLocalStorage';
import { NEW_SESSION_TUTORIAL_KEY } from '../hooks/useSetupTutorial';
import { wizardStorageKey } from '../campaignWizard/wizardAnswers';
import { EditCampaign } from './EditCampaign';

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

const adventure = (extra: Partial<AdventureDmPrepResponse> = {}): AdventureDmPrepResponse => ({
  revision: 7,
  dmPrep: BRIEF,
  finished: false,
  displayName: 'The Silent Bells',
  worldDescription: 'Tinkerdale',
  difficulty: 'hard',
  gameMode: 'fast',
  adventureFormat: 'long_lived',
  ...extra,
});

const serve = (loaded: AdventureDmPrepResponse, save: Response = json({ id: 'adv-1' })) => {
  mocks.apiFetch.mockImplementation((path: string, init?: RequestInit) => {
    if (path === '/session/adv-1/dm-prep') {
      return Promise.resolve(json(loaded));
    }
    if (path === '/session/adv-1/regenerate-dm-prep') {
      return Promise.resolve(json({ dmPrep: 'A new plan' }));
    }
    if (path === '/dm-prep/check') {
      return Promise.resolve(json(CHECK));
    }
    if (path === '/session/adv-1' && init?.method === 'PATCH') {
      return Promise.resolve(save);
    }
    return Promise.resolve(json({}, 404));
  });
};

const renderEdit = () => render(
  <MemoryRouter initialEntries={['/session/adv-1/edit-campaign']}>
    <Routes>
      <Route path="/session/:id/edit-campaign" element={<EditCampaign />} />
      <Route path="/" element={<p>home page</p>} />
    </Routes>
  </MemoryRouter>,
);

const click = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));

// Basics, then every story step, to the review.
const toReview = () => {
  click('Next');
  for (let i = 0; i < 8; i++) {
    click(screen.queryByRole('button', { name: 'Skip' }) ? 'Skip' : 'Next');
  }
};

const patchBody = () => {
  const call = mocks.apiFetch.mock.calls.find(([path, init]) => path === '/session/adv-1' && (init as RequestInit | undefined)?.method === 'PATCH');
  return JSON.parse(call![1].body as string) as Record<string, unknown>;
};

beforeEach(() => {
  installMockLocalStorage();
  localStorage.setItem(NEW_SESSION_TUTORIAL_KEY, '1');
  vi.clearAllMocks();
});

describe('EditCampaign', () => {
  it('regenerates only after confirmation and does not resubmit the persisted brief', async () => {
    serve(adventure());
    renderEdit();
    await screen.findByText('The basics');
    toReview();
    click('Regenerate');
    expect(mocks.apiFetch).not.toHaveBeenCalledWith('/session/adv-1/regenerate-dm-prep', expect.anything());
    click('Confirm');
    expect(await screen.findByDisplayValue('A new plan')).toBeVisible();
    click('Save changes');
    await screen.findByText('home page');
    expect(patchBody()).not.toHaveProperty('dmPrep');
  });

  it('opens the basics with the adventure settings and saves only what changed', async () => {
    serve(adventure());
    renderEdit();
    expect(await screen.findByText('The basics')).toBeTruthy();
    expect(screen.getByText(/^The Silent Bells: step 1/)).toBeTruthy();
    expect((screen.getByLabelText('Adventure idea') as HTMLTextAreaElement).value).toBe('Tinkerdale');
    expect((screen.getByRole('button', { name: 'Back' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy();
    click(/^Normal/);
    toReview();
    expect((screen.getByLabelText('DM Prep') as HTMLTextAreaElement).value).toBe(BRIEF);
    click('Save changes');
    expect(await screen.findByText('home page')).toBeTruthy();
    expect(patchBody()).toEqual({ difficulty: 'normal', gameMode: 'fast', worldDescription: 'Tinkerdale', expectedRevision: 7 });
    expect(localStorage.getItem(wizardStorageKey('ns-a'))).toBeNull();
  });

  it('sends the new DM Prep when a story step changed', async () => {
    serve(adventure());
    renderEdit();
    await screen.findByText('The basics');
    click('Next');
    click('Next');
    fireEvent.change(screen.getByLabelText('Villain'), { target: { value: 'Clangor, a dragon who wants friends.' } });
    for (let i = 0; i < 7; i++) {
      click(screen.queryByRole('button', { name: 'Skip' }) ? 'Skip' : 'Next');
    }
    fireEvent.change(screen.getByLabelText('Other notes'), { target: { value: 'Keep it light.' } });
    click('Save changes');
    await screen.findByText('home page');
    expect(patchBody().dmPrep).toBe('PREMISE: The bells of Tinkerdale are gone.\n\nVILLAIN: Clangor, a dragon who wants friends.\n\nKeep it light.');
    expect(patchBody().expectedRevision).toBe(7);
  });

  it('shows the server message when the adventure changed meanwhile, and keeps the answers', async () => {
    serve(adventure(), json({ error: 'stale_revision', message: 'The session changed since you opened this. Check the latest settings and try again.', currentRevision: 8 }, 409));
    renderEdit();
    await screen.findByText('The basics');
    toReview();
    click('Save changes');
    expect(await screen.findByText('The session changed since you opened this. Check the latest settings and try again.')).toBeTruthy();
    expect(screen.queryByText('home page')).toBeNull();
    expect((screen.getByLabelText('DM Prep') as HTMLTextAreaElement).value).toBe(BRIEF);
  });

  it('does not open a finished adventure for editing', async () => {
    serve(adventure({ finished: true }));
    renderEdit();
    expect(await screen.findByText('This adventure has ended, so its DM Prep can no longer change.')).toBeTruthy();
    expect(screen.queryByText('The basics')).toBeNull();
  });

  it('says so when the adventure cannot be found', async () => {
    mocks.apiFetch.mockResolvedValue(json({ error: 'Session not found' }, 404));
    renderEdit();
    expect(await screen.findByText('This adventure could not be opened.')).toBeTruthy();
  });
});
