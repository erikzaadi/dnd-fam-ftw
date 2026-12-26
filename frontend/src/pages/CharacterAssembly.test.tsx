import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CharacterAssembly } from './CharacterAssembly';

const mocks = vi.hoisted(() => ({
  apiFetch: vi.fn(),
  navigate: vi.fn(),
}));

vi.mock('../lib/api', () => ({
  apiFetch: mocks.apiFetch,
  imgSrc: (url: string | null | undefined) => url ?? '',
}));

vi.mock('../components/SiteHeader', () => ({ SiteHeader: () => null }));
vi.mock('../components/DmFooter', () => ({ DmFooter: () => null }));
vi.mock('../components/SetupTutorialOverlay', () => ({ SetupTutorialOverlay: () => null }));
vi.mock('../hooks/useSessionEvents', () => ({ useSessionEvents: () => {} }));

vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-router-dom')>();
  return {
    ...actual,
    useNavigate: () => mocks.navigate,
    useParams: () => ({ id: 'test-session-id' }),
  };
});

const makeJsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });

const makeSession = (turn: number, originStory?: string) => ({
  id: 'test-session-id',
  displayName: 'Test Realm',
  scene: 'A place',
  turn,
  party: [
    {
      id: 'c1',
      name: 'Brom',
      class: 'Fighter',
      species: 'Human',
      quirk: 'likes boulders',
      hp: 10,
      max_hp: 10,
      stats: { might: 5, magic: 1, mischief: 1 },
      inventory: [],
      buffs: [],
      status: 'active',
    },
  ],
  activeCharacterId: 'c1',
  savingsMode: true,
  gameOver: false,
  interventionState: { rescuesUsed: 0 },
  ...(originStory ? { originStory } : {}),
});

const mockApi = (session: ReturnType<typeof makeSession>) => {
  mocks.apiFetch.mockImplementation(async (url: string) => {
    if (url === '/session/test-session-id') {
      return makeJsonResponse(session);
    }
    if (url === '/characters/all') {
      return makeJsonResponse([]);
    }
    return makeJsonResponse({ success: true });
  });
};

const renderPage = () =>
  render(
    <MemoryRouter>
      <CharacterAssembly />
    </MemoryRouter>,
  );

const startCalls = () =>
  mocks.apiFetch.mock.calls.filter(([url]) => url === '/session/test-session-id/start');

describe('CharacterAssembly main button', () => {
  beforeEach(() => {
    mocks.apiFetch.mockReset();
    mocks.navigate.mockReset();
    localStorage.clear();
  });

  it('starts a new adventure with BEGIN ADVENTURE', async () => {
    mockApi(makeSession(1));
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: 'BEGIN ADVENTURE' }));

    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith('/session/test-session-id'));
    expect(startCalls()).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Back to the adventure' })).toBeNull();
  });

  it('keeps BEGIN ADVENTURE when only an origin story exists', async () => {
    mockApi(makeSession(1, 'Long ago...'));
    renderPage();

    expect(await screen.findByRole('button', { name: 'BEGIN ADVENTURE' })).toBeTruthy();
  });

  it('goes back to a running adventure without starting it again', async () => {
    mockApi(makeSession(5, 'Long ago...'));
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: 'Back to the adventure' }));

    expect(mocks.navigate).toHaveBeenCalledWith('/session/test-session-id');
    expect(startCalls()).toHaveLength(0);
    expect(screen.queryByRole('button', { name: 'BEGIN ADVENTURE' })).toBeNull();
  });
});

describe('CharacterAssembly Add an AI healer', () => {
  beforeEach(() => {
    mocks.apiFetch.mockReset();
    mocks.navigate.mockReset();
    localStorage.clear();
  });

  it('opens the new hero form as an AI Light Keeper healer', async () => {
    mockApi(makeSession(1));
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: 'Add an AI healer' }));

    expect(screen.getByText('Create New Hero')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Light Keeper/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('radio', { name: 'The AI' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('radio', { name: /Healer/ })).toHaveAttribute('aria-checked', 'true');
  });
});
