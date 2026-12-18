import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SharedStory } from './SharedStory';

vi.mock('../components/SiteHeader', () => ({ SiteHeader: () => null }));
vi.mock('../components/FullscreenImage', () => ({ FullscreenImage: () => null }));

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
  <MemoryRouter initialEntries={[`/story/${token}`]}>
    <Routes>
      <Route path="/story/:token" element={<SharedStory />} />
    </Routes>
  </MemoryRouter>,
);

describe('SharedStory', () => {
  it('shows the story, the heroes, the epilogue and a way to play', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({
      status: 'ended', recap: 'Old news',
      title: 'The Lantern Thief',
      heroes: [{ name: 'Pip', class: 'Rogue', avatarUrl: '/images/pip.png' }, { name: 'Bramble', class: 'Druid' }],
      turns: [{ narration: 'The lanterns go dark.', imageUrl: '/images/scene.png' }, { narration: 'Moth dust leads to the tower.' }],
      epilogue: 'The Moon Lantern rises over Willowmere.',
    }), { status: 200 }));
    renderAt('tok');
    expect(await screen.findByRole('heading', { name: 'The Lantern Thief' })).toBeTruthy();
    expect(screen.getByText('A shared adventure')).toBeTruthy();
    expect(screen.getByText('The End')).toBeTruthy();
    expect(screen.queryByText('The story so far')).toBeNull();
    expect(screen.getByText('Pip')).toBeTruthy();
    expect(screen.getByText('Druid')).toBeTruthy();
    expect(screen.getByText('The lanterns go dark.')).toBeTruthy();
    expect(screen.getByText('Moth dust leads to the tower.')).toBeTruthy();
    expect(screen.getByText('The Moon Lantern rises over Willowmere.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Play your own adventure' }).getAttribute('href')).toBe('/login');
    expect(fetchMock).toHaveBeenCalledWith(expect.stringMatching(/\/story\/tok$/));
    expect(document.head.querySelector('meta[name="robots"]')?.getAttribute('content')).toBe('noindex');
  });

  it.each([
    ['in_progress', 'Still being played', 'A clue.'],
    ['in_progress', 'Still being played', null],
    ['fallen', 'The party fell', 'A clue.'],
  ])('shows %s with recap %s %s', async (status, badge, recap) => {
    fetchMock.mockResolvedValue(Response.json({
      title: 'The Tower', status, recap, heroes: [], turns: [{ narration: 'A door opens.' }], epilogue: 'Earlier ending',
    }));
    renderAt('tok');
    expect(await screen.findByText(badge!)).toBeTruthy();
    expect(screen.getByText('A door opens.')).toBeTruthy();
    expect(screen.queryByText('The End')).toBeNull();
    expect(!!screen.queryByText('The story so far')).toBe(!!recap);
    if (recap) {
      expect(screen.getByText(recap)).toBeTruthy();
    }
  });

  it('says so when the story is no longer shared', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ error: 'story_not_shared' }), { status: 404 }));
    renderAt('gone');
    expect(await screen.findByRole('heading', { name: "This story isn't shared anymore" })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Play your own adventure' })).toBeTruthy();
  });

  it('says so when the story cannot be loaded', async () => {
    fetchMock.mockRejectedValue(new Error('offline'));
    renderAt('tok');
    expect(await screen.findByRole('heading', { name: "This story couldn't be loaded" })).toBeTruthy();
  });
});
