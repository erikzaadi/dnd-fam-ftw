import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SharedHero } from './SharedHero';

vi.mock('../components/SiteHeader', () => ({ SiteHeader: () => null }));

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  document.head.querySelectorAll('meta[name="robots"]').forEach(meta => meta.remove());
});

const renderAt = (token: string) => render(
  <MemoryRouter initialEntries={[`/hero/${token}`]}>
    <Routes>
      <Route path="/hero/:token" element={<SharedHero />} />
    </Routes>
  </MemoryRouter>,
);

describe('SharedHero', () => {
  it('shows the hero card and a way to play', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({
      name: 'Pip', class: 'Rogue', levelLabel: 'Level 10, Ten-acious', avatarUrl: '/images/pip.png', adventureTitle: 'The Lantern Thief',
    }), { status: 200 }));
    renderAt('tok');
    expect(await screen.findByRole('heading', { name: 'Pip' })).toBeTruthy();
    expect(screen.getByText('Rogue')).toBeTruthy();
    expect(screen.getByText('Level 10, Ten-acious')).toBeTruthy();
    expect(screen.getByText('The Lantern Thief')).toBeTruthy();
    expect(screen.getByRole('img', { name: 'Portrait of Pip' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Play your own adventure' }).getAttribute('href')).toBe('/login');
    expect(fetchMock).toHaveBeenCalledWith(expect.stringMatching(/\/hero\/tok$/));
    expect(document.head.querySelector('meta[name="robots"]')?.getAttribute('content')).toBe('noindex');
  });

  it('shows the quirk and traits when shared, and nothing extra without them', async () => {
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({
      name: 'Pip', class: 'Rogue', levelLabel: 'Level 4', adventureTitle: 'The Lantern Thief', quirk: 'Hums constantly',
      traits: [{ name: 'Rally', description: 'Cheers an ally on.', support: true, whenItWorks: 'Adds +2 healing when Pip heals a teammate. Works on a successful roll.' }, { name: 'Quick Hands', description: 'Never drops a thing.' }],
    }), { status: 200 }));
    const { unmount } = renderAt('tok');
    expect(await screen.findByText('"Hums constantly"')).toBeTruthy();
    expect(screen.getAllByTestId('trait-when').map(line => line.textContent)).toEqual(['Adds +2 healing when Pip heals a teammate. Works on a successful roll.']);
    expect(screen.getByRole('heading', { name: 'Traits' })).toBeTruthy();
    expect(screen.getByText('Cheers an ally on.')).toBeTruthy();
    expect(screen.getByText('Quick Hands')).toBeTruthy();
    expect(screen.getAllByText('Helps the party')).toHaveLength(1);
    unmount();

    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({
      name: 'Pip', class: 'Rogue', levelLabel: 'Level 4', adventureTitle: 'The Lantern Thief',
    }), { status: 200 }));
    renderAt('tok');
    expect(await screen.findByRole('heading', { name: 'Pip' })).toBeTruthy();
    expect(screen.queryByTestId('hero-traits')).toBeNull();
    expect(screen.queryByText(/^".*"$/)).toBeNull();
  });

  it('says so when the hero is no longer shared', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ error: 'hero_not_shared' }), { status: 404 }));
    renderAt('gone');
    expect(await screen.findByRole('heading', { name: "This hero isn't shared anymore" })).toBeTruthy();
  });

  it('says so when the hero cannot be loaded', async () => {
    fetchMock.mockRejectedValue(new Error('offline'));
    renderAt('tok');
    expect(await screen.findByRole('heading', { name: "This hero couldn't be loaded" })).toBeTruthy();
  });
});
