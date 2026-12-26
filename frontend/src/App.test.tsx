import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import { audioManager } from './audio/audioManager';

const mocks = vi.hoisted(() => ({
  signedIn: false,
}));

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

vi.mock('./lib/api', async importOriginal => ({
  ...(await importOriginal<typeof import('./lib/api')>()),
  apiFetch: vi.fn(async (path: string) => {
    if (path === '/auth/config') {
      return json({ enabled: true });
    }
    if (path === '/auth/me') {
      return mocks.signedIn
        ? json({ email: 'hero@example.com', namespaceId: 'ns-a' })
        : json({ error: 'unauthorized' }, 401);
    }
    return json({ currentNamespaceId: 'ns-a', namespaces: [], canInvite: false });
  }),
}));
vi.mock('./audio/audioManager', () => ({
  audioManager: { updateSettings: vi.fn(), stopMusic: vi.fn(), unlockOnFirstGesture: vi.fn() },
}));
vi.mock('./components/SoundChip', () => ({ SoundChip: () => null }));
vi.mock('./pages/Home', () => ({ Home: () => <div>Home page</div> }));
vi.mock('./pages/Session', async () => {
  const { Link } = await import('react-router-dom');
  return { SessionPage: () => <Link to="/">Leave</Link> };
});
vi.mock('./pages/Login', () => ({ Login: () => <div>Login page</div> }));

const LocationProbe = () => <div data-testid="location">{useLocation().pathname}</div>;

const renderAt = (path: string) => render(
  <MemoryRouter initialEntries={[path]}>
    <App />
    <LocationProbe />
  </MemoryRouter>,
);

beforeEach(() => {
  mocks.signedIn = false;
  sessionStorage.clear();
  localStorage.clear();
});

describe('App routes', () => {
  it('shows How to Play to a signed-out visitor, with back going to sign-in', async () => {
    renderAt('/how-to-play');
    expect(await screen.findByText("Let's Roll")).toBeTruthy();
    expect(screen.getByTestId('location').textContent).toBe('/how-to-play');
    expect(screen.queryByRole('button', { name: 'Account menu' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Back to sign in' }));
    expect(await screen.findByText('Login page')).toBeTruthy();
  });

  it('keeps How to Play as today when signed in, with back going home', async () => {
    mocks.signedIn = true;
    renderAt('/how-to-play');
    expect(await screen.findByRole('button', { name: 'Account menu' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Back to home' }));
    expect(await screen.findByText('Home page')).toBeTruthy();
  });

  it('still sends a signed-out visitor from other pages to sign-in', async () => {
    renderAt('/');
    expect(await screen.findByText('Login page')).toBeTruthy();
    expect(screen.getByTestId('location').textContent).toBe('/login');
  });

  it('shows a not found page for an unknown address when signed in, with a way home', async () => {
    mocks.signedIn = true;
    renderAt('/no-such-place');
    fireEvent.click(await screen.findByRole('button', { name: 'Back to your adventures' }));
    expect(await screen.findByText('Home page')).toBeTruthy();
  });

  it('stops the music when an adventure is left for Home', async () => {
    mocks.signedIn = true;
    vi.mocked(audioManager.stopMusic).mockClear();
    renderAt('/session/s-1');
    const leave = await screen.findByText('Leave');
    expect(audioManager.stopMusic).not.toHaveBeenCalled();
    fireEvent.click(leave);
    expect(await screen.findByText('Home page')).toBeTruthy();
    expect(audioManager.stopMusic).toHaveBeenCalled();
  });
});
