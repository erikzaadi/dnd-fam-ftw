import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ShareStoryPanel } from './ShareStoryPanel';

const mocks = vi.hoisted(() => ({
  apiFetch: vi.fn(),
  auth: { user: { email: 'a@example.com', namespaceId: 'realm', deviceSession: false } as { deviceSession: boolean } | null },
}));
vi.mock('../lib/api', () => ({
  apiFetch: mocks.apiFetch,
  apiUrl: (path: string) => `/api${path}`,
  publicAssetUrl: (path: string) => `/${path.replace(/^\//, '')}`,
}));
vi.mock('../contexts/AuthContext', () => ({ useAuth: () => mocks.auth }));

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const TOKEN = 'a'.repeat(43);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.auth.user = { deviceSession: false };
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const routes = (status: { shared: boolean; createdAt: number | null }) => {
  mocks.apiFetch.mockImplementation((_path: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    if (method === 'GET') {
      return Promise.resolve(json(status));
    }
    if (method === 'POST') {
      return Promise.resolve(json({ token: TOKEN, createdAt: 1 }, 201));
    }
    return Promise.resolve(json({ shared: false, createdAt: null }));
  });
};

describe('ShareStoryPanel', () => {
  it('turns sharing on, shows the link and copies it', async () => {
    routes({ shared: false, createdAt: null });
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    render(<ShareStoryPanel sessionId="s1" />);
    const toggle = await screen.findByRole('switch', { name: 'Share this story' }) as HTMLInputElement;
    expect(toggle.checked).toBe(false);
    fireEvent.click(toggle);
    const link = await screen.findByLabelText('Story link') as HTMLInputElement;
    expect(link.value).toBe(`${window.location.origin}/story/${TOKEN}`);
    expect(mocks.apiFetch).toHaveBeenCalledWith('/session/s1/story-share', { method: 'POST' });
    fireEvent.click(screen.getByRole('button', { name: 'Copy link' }));
    expect(await screen.findByRole('button', { name: 'Copied!' })).toBeTruthy();
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/story/${TOKEN}`);
  });

  it('offers the phone share sheet where there is one', async () => {
    routes({ shared: false, createdAt: null });
    const share = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { ...navigator, share });
    render(<ShareStoryPanel sessionId="s1" />);
    fireEvent.click(await screen.findByRole('switch', { name: 'Share this story' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Share...' }));
    expect(share).toHaveBeenCalledWith({ title: 'Our adventure', url: `${window.location.origin}/story/${TOKEN}` });
  });

  it('turns sharing off for a story that is already shared', async () => {
    routes({ shared: true, createdAt: 1 });
    render(<ShareStoryPanel sessionId="s1" />);
    const toggle = await screen.findByRole('switch', { name: 'Share this story' }) as HTMLInputElement;
    expect(toggle.checked).toBe(true);
    expect(screen.getByRole('button', { name: 'Get a new link' })).toBeTruthy();
    fireEvent.click(toggle);
    await waitFor(() => expect((screen.getByRole('switch', { name: 'Share this story' }) as HTMLInputElement).checked).toBe(false));
    expect(mocks.apiFetch).toHaveBeenCalledWith('/session/s1/story-share', { method: 'DELETE' });
  });

  it('shows an error when sharing fails', async () => {
    mocks.apiFetch.mockImplementation((_path: string, init?: RequestInit) =>
      Promise.resolve(init?.method === 'POST' ? json({ error: 'adventure_not_ended' }, 409) : json({ shared: false, createdAt: null })));
    render(<ShareStoryPanel sessionId="s1" />);
    fireEvent.click(await screen.findByRole('switch', { name: 'Share this story' }));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.queryByLabelText('Story link')).toBeNull();
  });

  it('stays hidden on a TV', () => {
    mocks.auth.user = { deviceSession: true };
    const { container } = render(<ShareStoryPanel sessionId="s1" />);
    expect(container.innerHTML).toBe('');
    expect(mocks.apiFetch).not.toHaveBeenCalled();
  });
});
