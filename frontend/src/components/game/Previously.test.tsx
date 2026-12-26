import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { usePreviously } from '../../hooks/usePreviously';
import { Previously } from './Previously';

const get = vi.hoisted(() => vi.fn());
vi.mock('../../lib/api', () => ({ apiFetch: get }));

function Opening({ turns }: { turns: number }) {
  const card = usePreviously('a', turns, false, 'The dragon left.');
  return card.summary ? <Previously id="a" {...card} /> : null;
}

function open(minutes: number, turns = 2) {
  get.mockReset().mockResolvedValue(Response.json([{ id: 'a', lastPlayedAt: new Date(Date.now() - minutes * 60000).toISOString(), storySummary: 'A key!' }]));
  render(<MemoryRouter><Opening turns={turns} /></MemoryRouter>);
}

it('offers Play, TLDR and Movie after a break and dismisses with Enter', async () => {
  open(361);
  expect(await screen.findByText('A key!')).toBeVisible();
  expect(screen.getByText('Read the recap')).toHaveAttribute('href', '/session/a/recap?view=tldr');
  expect(screen.getByText('Watch the movie')).toHaveAttribute('href', '/session/a/recap?view=movie');
  await userEvent.keyboard('{ArrowRight}');
  expect(screen.getByText('Read the recap')).toHaveFocus();
  await userEvent.keyboard('{ArrowLeft}{Enter}');
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('closes with Escape', async () => {
  open(600);
  await screen.findByRole('dialog');
  await userEvent.keyboard('{Escape}');
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('skips the opening turn', () => {
  open(600, 1);
  expect(get).not.toHaveBeenCalled();
});

it('skips a recent adventure', async () => {
  open(10);
  await get.mock.results[0].value;
  expect(screen.queryByRole('dialog')).toBeNull();
});
