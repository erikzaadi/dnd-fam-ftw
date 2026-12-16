import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthConfigResponse } from '../types';
import { Login } from './Login';

const mocks = vi.hoisted(() => ({
  apiFetch: vi.fn(),
  navigate: vi.fn(),
  config: null as AuthConfigResponse | null,
}));

vi.mock('../lib/api', () => ({
  apiFetch: mocks.apiFetch,
  apiUrl: (path: string) => path,
  imgSrc: (path: string) => path,
}));

vi.mock('../contexts/AuthContext', () => ({
  useAuth: () => ({ config: mocks.config }),
}));

vi.mock('../components/SiteHeader', () => ({ SiteHeader: () => null }));
vi.mock('../components/DmFooter', () => ({ DmFooter: () => null }));

vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-router-dom')>();
  return { ...actual, useNavigate: () => mocks.navigate };
});

const renderLogin = (path = '/login') => render(
  <MemoryRouter initialEntries={[path]}>
    <Login />
  </MemoryRouter>,
);

beforeEach(() => {
  vi.clearAllMocks();
  sessionStorage.clear();
  mocks.config = { enabled: true, signupMode: 'open', providers: { google: true, email: true }, deviceSignIn: false };
});

describe('Login', () => {
  it('offers email codes and Google when both are configured', () => {
    renderLogin();
    expect(screen.getByRole('button', { name: 'Email me a code' })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Continue with Google/ })).toBeTruthy();
    expect(screen.getByText('New here? Verify your email and start playing.')).toBeTruthy();
  });

  it('shows only Google when email sign-in is not configured', () => {
    mocks.config = { enabled: true, signupMode: 'invite_only', providers: { google: true, email: false }, deviceSignIn: false };
    renderLogin();
    expect(screen.queryByRole('button', { name: 'Email me a code' })).toBeNull();
    expect(screen.getByRole('button', { name: /Sign in with Google/ })).toBeTruthy();
  });

  it('offers TV sign-in only when the realm allows it', () => {
    renderLogin();
    expect(screen.queryByRole('link', { name: /Playing on a TV/ })).toBeNull();
    mocks.config = { ...mocks.config!, deviceSignIn: true };
    renderLogin();
    expect(screen.getByRole('link', { name: /Playing on a TV/ }).getAttribute('href')).toBe('/tv');
  });

  it('starts an email sign-in and moves to the code screen', async () => {
    mocks.apiFetch.mockResolvedValue(new Response(JSON.stringify({
      challengeId: 'challenge-1', maskedEmail: 'h***@example.com', resendAfterSeconds: 60, expiresInSeconds: 600,
    }), { status: 202 }));
    renderLogin();
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'hero@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Email me a code' }));
    await waitFor(() => expect(mocks.navigate).toHaveBeenCalledWith('/verify-email'));
    expect(JSON.parse(sessionStorage.getItem('emailSignIn')!)).toMatchObject({ challengeId: 'challenge-1', email: 'hero@example.com' });
  });

  it('explains a rate limit without leaving the page', async () => {
    mocks.apiFetch.mockResolvedValue(new Response(JSON.stringify({ error: 'rate_limited', retryAfterSeconds: 120 }), { status: 429 }));
    renderLogin();
    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'hero@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Email me a code' }));
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'Too many codes requested. Try again in 2 minutes.');
    expect(mocks.navigate).not.toHaveBeenCalled();
  });

  it('tells newcomers before they tap Google that the email code creates the account', () => {
    renderLogin();
    expect(screen.getByText('New here? Create your account with an email code first. Google works once you have.')).toBeTruthy();
  });

  it('keeps the invite-only wording without the newcomer Google hint', () => {
    mocks.config = { ...mocks.config!, signupMode: 'invite_only' };
    renderLogin();
    expect(screen.queryByText(/Google works once you have/)).toBeNull();
    expect(screen.getByText('Sign in to access your party and realms.')).toBeTruthy();
  });

  it('does not repeat the hint when Google already sent a newcomer back', () => {
    renderLogin('/login?error=use_email_code');
    expect(screen.queryByText(/Google works once you have/)).toBeNull();
  });

  it('tells signed-out visitors what the game is, after the sign-in form', () => {
    renderLogin();
    const pitch = screen.getByRole('region', { name: /family D&D night/ });
    expect(pitch.textContent).toContain('Every phone and tablet at the table follows along live.');
    expect(screen.getAllByRole('img').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByRole('link', { name: 'How to Play' }).getAttribute('href')).toBe('/how-to-play');
    const emailButton = screen.getByRole('button', { name: 'Email me a code' });
    expect(emailButton.compareDocumentPosition(pitch) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('asks new Google users to create their account with an email code', () => {
    renderLogin('/login?error=use_email_code');
    expect(screen.getByText('New here? Create your account with an email code first. After that, Google sign-in works too.')).toBeTruthy();
  });
});
