import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ShareHeroPanel } from './ShareHeroPanel';
import { CharacterPopup } from './CharacterPopup';
import { LevelUpCelebration } from './game/LevelUpCelebration';
import type { Character } from '../types';

const mocks = vi.hoisted(() => ({
  apiFetch: vi.fn(),
  auth: { user: { deviceSession: false } as { deviceSession: boolean } | null },
}));
vi.mock('../lib/api', () => ({
  apiFetch: mocks.apiFetch,
  apiUrl: (path: string) => `/api${path}`,
  publicAssetUrl: (path: string) => `/${path.replace(/^\//, '')}`,
  imgSrc: (url: string) => url,
}));
vi.mock('../contexts/AuthContext', () => ({ useAuth: () => mocks.auth }));

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const TOKEN = 'h'.repeat(43);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.auth.user = { deviceSession: false };
  mocks.apiFetch.mockImplementation((_path: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    if (method === 'GET') {
      return Promise.resolve(json({ shared: false, createdAt: null }));
    }
    if (method === 'POST') {
      return Promise.resolve(json({ token: TOKEN, createdAt: 1 }, 201));
    }
    return Promise.resolve(json({ shared: false, createdAt: null }));
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const pip = {
  id: 'hero-1', name: 'Pip', class: 'Rogue', species: 'Halfling', quirk: 'Hums', hp: 8, max_hp: 10,
  stats: { might: 1, magic: 2, mischief: 3 }, inventory: [], status: 'active',
} as unknown as Character;

describe('ShareHeroPanel', () => {
  it('shares one hero and shows its link', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { ...navigator, share });
    render(<ShareHeroPanel sessionId="s1" heroId="hero 1" heroName="Pip" />);
    fireEvent.click(await screen.findByRole('switch', { name: 'Share this hero' }));
    const link = await screen.findByLabelText('Hero link') as HTMLInputElement;
    expect(link.value).toBe(`${window.location.origin}/hero/${TOKEN}`);
    expect(mocks.apiFetch).toHaveBeenCalledWith('/session/s1/heroes/hero%201/share', { method: 'POST' });
    fireEvent.click(screen.getByRole('button', { name: 'Share...' }));
    expect(share).toHaveBeenCalledWith({ title: 'Pip', url: `${window.location.origin}/hero/${TOKEN}` });
  });

  it('is not offered on a TV', () => {
    mocks.auth.user = { deviceSession: true };
    render(<ShareHeroPanel sessionId="s1" heroId="hero-1" heroName="Pip" />);
    expect(screen.queryByTestId('share-hero-panel')).toBeNull();
    expect(mocks.apiFetch).not.toHaveBeenCalled();
  });
});

describe('sharing from the hero card', () => {
  it('shows the switch in the hero popup only when sharing is offered', async () => {
    const { unmount } = render(<CharacterPopup character={pip} onClose={vi.fn()} onAvatarClick={vi.fn()} />);
    expect(screen.queryByTestId('share-hero-panel')).toBeNull();
    unmount();
    render(<CharacterPopup character={pip} onClose={vi.fn()} onAvatarClick={vi.fn()} shareSessionId="s1" />);
    expect(await screen.findByRole('switch', { name: 'Share this hero' })).toBeTruthy();
    expect(mocks.apiFetch).toHaveBeenCalledWith('/session/s1/heroes/hero-1/share');
  });
});

describe('sharing from the level 10 celebration', () => {
  const levelTen = { heroId: 'hero-1', name: 'Pip', level: 10, maxLevel: true };

  it('offers the switch at level 10 and waits for a tap instead of moving on', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const onDismiss = vi.fn();
    render(<LevelUpCelebration levelUp={levelTen} onDismiss={onDismiss} autoDismissMs={1000} sessionId="s1" />);
    const toggle = await screen.findByRole('switch', { name: 'Share this hero' });
    fireEvent.click(toggle);
    expect(await screen.findByLabelText('Hero link')).toBeTruthy();
    vi.advanceTimersByTime(5000);
    expect(onDismiss).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Hooray!' }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('does not offer it below level 10', () => {
    render(<LevelUpCelebration levelUp={{ ...levelTen, level: 4, maxLevel: false }} onDismiss={vi.fn()} autoDismissMs={0} sessionId="s1" />);
    expect(screen.queryByTestId('share-hero-panel')).toBeNull();
  });
});
