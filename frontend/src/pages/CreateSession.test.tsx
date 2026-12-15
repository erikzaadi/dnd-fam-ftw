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

vi.mock('../lib/api', () => ({
  apiFetch: mocks.apiFetch,
  imgSrc: (url: string | null | undefined) => url ?? '/images/default_scene.png',
}));
vi.mock('../contexts/AuthContext', () => ({ useAuth: () => mocks.auth }));
vi.mock('../components/SiteHeader', () => ({ SiteHeader: () => null }));
vi.mock('../components/DmFooter', () => ({ DmFooter: () => null }));

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

const CHECK = { sections: ['PREMISE', 'VILLAIN'], hasSeedBlock: false, seeds: [], skippedSeeds: [], gates: [], warnings: [] };

const renderWizard = () => render(
  <MemoryRouter initialEntries={['/create-session']}>
    <Routes>
      <Route path="/create-session" element={<CreateSession />} />
      <Route path="/session/:id/assembly" element={<p>assembly page</p>} />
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
    expect(screen.getByText('A moonlit candy forest')).toBeTruthy();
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
    click('Create adventure');
    await screen.findByText('assembly page');
    expect(createBody()).toMatchObject({ difficulty: 'hard', gameMode: 'fast', adventureFormat: 'long_lived' });
    expect(createBody()).not.toHaveProperty('dmPrep');
  });

  it('Advanced skips to review, checks the DM Prep and sends long_lived', async () => {
    renderWizard();
    click(/^Advanced/);
    click('Next');
    expect(screen.getByText('The basics')).toBeTruthy();
    click('Next');
    fireEvent.change(screen.getByLabelText('DM Prep'), { target: { value: 'PREMISE: bells.\nVILLAIN: Clangor.' } });
    expect(await screen.findByText('PREMISE, VILLAIN', {}, { timeout: 2000 })).toBeTruthy();
    expect(mocks.apiFetch).toHaveBeenCalledWith('/dm-prep/check', expect.objectContaining({
      body: JSON.stringify({ dmPrep: 'PREMISE: bells.\nVILLAIN: Clangor.', adventureFormat: 'long_lived' }),
    }));
    click('Create adventure');
    await screen.findByText('assembly page');
    expect(createBody()).toEqual({ worldDescription: '', difficulty: 'normal', gameMode: 'balanced', adventureFormat: 'long_lived', dmPrep: 'PREMISE: bells.\nVILLAIN: Clangor.' });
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

  it('switching flows keeps what was typed', () => {
    renderWizard();
    click('Next');
    fireEvent.change(screen.getByLabelText('Adventure idea'), { target: { value: 'Sky pirates' } });
    click('Back');
    click(/^Advanced/);
    click('Next');
    expect((screen.getByLabelText('Adventure idea') as HTMLTextAreaElement).value).toBe('Sky pirates');
  });

  it('shows the server message when creating fails', async () => {
    mocks.apiFetch.mockImplementation(() => Promise.resolve(json({ error: 'session_limit', message: 'This realm has 20 adventures.' }, 403)));
    renderWizard();
    click('Next');
    for (let i = 0; i < 4; i++) {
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
      '/images/campaign_wizard/header.png',
      '/images/campaign_wizard/apprentice.png',
      '/images/campaign_wizard/advanced.png',
    ]);
    fireEvent.error(pictures[1]);
    expect(pictures[1].getAttribute('src')).toBe('/images/dm_thinking.png');
  });
});
