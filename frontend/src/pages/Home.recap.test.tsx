import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import { installMockLocalStorage } from '../test/mockLocalStorage';
import { Home } from './Home';

const auth = vi.hoisted(() => ({ enabled: true, user: { deviceSession: false } }));
const requests = vi.hoisted(() => vi.fn());
const navigate = vi.hoisted(() => vi.fn());

vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-router-dom')>();
  return { ...actual, useNavigate: () => navigate };
});
vi.mock('../components/SetupTutorialOverlay', () => ({ SetupTutorialOverlay: () => null }));
vi.mock('../components/FirstRunWizard', () => ({ FirstRunWizard: () => null }));
vi.mock('../components/SiteHeader', () => ({ SiteHeader: () => null }));
vi.mock('../contexts/AuthContext', () => ({ useAuth: () => auth }));
vi.mock('../lib/eventStream', () => ({ openEventStream: () => undefined }));

const hero = { id: 'h1', name: 'Brom', class: 'Fighter', species: 'Human', hp: 10, max_hp: 10 };
const sessions = [
  { id: 'live-1', displayName: 'Live Realm', difficulty: 'normal', gameMode: 'balanced', party: [hero] },
  { id: 'fallen-1', displayName: 'Fallen Realm', difficulty: 'normal', gameMode: 'balanced', gameOver: true, party: [hero] },
];

vi.mock('../lib/api', () => ({
  apiFetch: async (path: string) => {
    requests(path);
    return Response.json(path === '/sessions' ? sessions : { maxSessions: null });
  },
  imgSrc: (path: string) => path,
}));

beforeEach(() => {
  installMockLocalStorage();
  navigate.mockReset();
  requests.mockClear();
  auth.user.deviceSession = false;
});

const cardFor = async (name: string) => {
  const title = await screen.findByText(name);
  const card = title.closest('div.cursor-pointer');
  if (!card) {
    throw new Error(`No card row for ${name}`);
  }
  return within(card as HTMLElement);
};

it('opens a live adventure directly from Enter', async () => {
  render(<MemoryRouter><Home /></MemoryRouter>);
  const card = await cardFor('Live Realm');

  fireEvent.click(card.getByRole('button', { name: /Enter/ }));

  expect(navigate).toHaveBeenCalledWith('/session/live-1');
});

it('shows a Recap button on a live card that opens the recap', async () => {
  render(<MemoryRouter><Home /></MemoryRouter>);
  const card = await cardFor('Live Realm');

  fireEvent.click(card.getByRole('button', { name: 'Recap' }));

  expect(navigate).toHaveBeenCalledWith('/session/live-1/recap');
});

it('keeps the recap for a fallen adventure and adds no Recap button there', async () => {
  render(<MemoryRouter><Home /></MemoryRouter>);
  const card = await cardFor('Fallen Realm');

  expect(card.queryByRole('button', { name: 'Recap' })).toBeNull();
  fireEvent.click(card.getByRole('button', { name: 'Chronicle' }));

  expect(navigate).toHaveBeenCalledWith('/session/fallen-1/recap');
});

it.each([false, true])('scopes hero sharing to the selected adventure (TV: %s)', async tv => {
  auth.user.deviceSession = tv;
  render(<MemoryRouter><Home /></MemoryRouter>);
  const card = await cardFor('Live Realm');
  fireEvent.click(card.getByRole('button', { name: 'Info' }));
  fireEvent.click(screen.getByRole('button', { name: /Brom/ }));

  expect(screen.getAllByText('Brom').length).toBeGreaterThan(1);
  if (tv) {
    expect(screen.queryByTestId('share-hero-panel')).toBeNull();
    expect(requests).not.toHaveBeenCalledWith(expect.stringContaining('/heroes/'));
  } else {
    expect(await screen.findByTestId('share-hero-panel')).toBeInTheDocument();
    expect(requests).toHaveBeenCalledWith('/session/live-1/heroes/h1/share');
  }
});
