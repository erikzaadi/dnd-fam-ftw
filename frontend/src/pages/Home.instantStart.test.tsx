import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { installMockLocalStorage } from '../test/mockLocalStorage';
import { Home } from './Home';

const instantStart = vi.hoisted(() => vi.fn<() => Promise<Response>>());

vi.mock('../components/SetupTutorialOverlay', () => ({ SetupTutorialOverlay: () => null }));
vi.mock('../components/FirstRunWizard', () => ({ FirstRunWizard: () => null }));
vi.mock('../components/SiteHeader', () => ({ SiteHeader: () => null }));
vi.mock('../contexts/AuthContext', () => ({ useAuth: () => ({ enabled: false }) }));
vi.mock('../lib/eventStream', () => ({ openEventStream: () => undefined }));
vi.mock('../lib/api', () => ({
  apiFetch: async (path: string) => {
    if (path === '/session/instant-start') {
      return instantStart();
    }
    return Response.json(path === '/sessions' ? [] : { maxSessions: null });
  },
  imgSrc: (path: string) => path,
}));

const FAILED = "The DM couldn't start an adventure. Try again in a moment.";

beforeEach(() => {
  installMockLocalStorage();
  instantStart.mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

const renderHome = () => render(<MemoryRouter><Home /></MemoryRouter>);

const clickQuickStart = async () => {
  const button = await screen.findByRole('button', { name: /Roll the Bones/ });
  fireEvent.click(button);
  return button;
};

it('shows a friendly message on a 500 response and lets the player retry', async () => {
  instantStart.mockResolvedValue(new Response('boom', { status: 500 }));
  renderHome();

  const button = await clickQuickStart();

  expect(await screen.findByRole('alert')).toHaveTextContent(FAILED);
  expect(screen.queryByRole('button', { name: 'Your Realm' })).not.toBeInTheDocument();
  await waitFor(() => expect(button).not.toBeDisabled());
  expect(console.error).toHaveBeenCalledWith('[InstantStart] POST failed:', 500, 'boom');
});

it('shows a friendly message on a network error', async () => {
  instantStart.mockRejectedValue(new TypeError('Failed to fetch'));
  renderHome();

  const button = await clickQuickStart();

  expect(await screen.findByRole('alert')).toHaveTextContent(FAILED);
  await waitFor(() => expect(button).not.toBeDisabled());
  expect(console.error).toHaveBeenCalledWith('[InstantStart] Request failed:', expect.any(TypeError));
});

it('keeps the limit message and realm link for a 429 response', async () => {
  instantStart.mockResolvedValue(Response.json({ message: 'Daily limit reached.' }, { status: 429 }));
  renderHome();

  await clickQuickStart();

  const alert = await screen.findByRole('alert');
  expect(alert).toHaveTextContent('Daily limit reached.');
  expect(alert).not.toHaveTextContent(FAILED);
  expect(screen.getByRole('button', { name: 'Your Realm' })).toBeInTheDocument();
});

it('falls back to the resting message for a 403 response without a body', async () => {
  instantStart.mockResolvedValue(new Response('', { status: 403 }));
  renderHome();

  await clickQuickStart();

  expect(await screen.findByRole('alert')).toHaveTextContent('The realm is resting right now. Try again later.');
  expect(screen.getByRole('button', { name: 'Your Realm' })).toBeInTheDocument();
});
