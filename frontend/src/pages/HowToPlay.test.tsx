import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { HowToPlay } from './HowToPlay';

vi.mock('../components/SiteHeader', () => ({ SiteHeader: () => null }));
vi.mock('../components/DmFooter', () => ({ DmFooter: () => null }));

const groups = () => [...document.querySelectorAll('details')];

it('starts with every More to know group collapsed and opens one from its summary', () => {
  render(<MemoryRouter><HowToPlay /></MemoryRouter>);
  expect(groups()).toHaveLength(10);
  expect(groups().every(group => !group.open)).toBe(true);

  fireEvent.click(screen.getByRole('heading', { name: 'AI heroes' }));
  expect(groups().filter(group => group.open).map(group => group.id)).toEqual(['aiHeroes']);
});

it('opens a group from the list of groups', () => {
  render(<MemoryRouter><HowToPlay /></MemoryRouter>);
  fireEvent.click(screen.getByRole('button', { name: 'Privacy and source' }));
  expect(groups().filter(group => group.open).map(group => group.id)).toEqual(['privacy']);
  expect(document.activeElement?.textContent).toBe('Privacy and source');
});

it('scrolls to the three stats from the turn steps', () => {
  render(<MemoryRouter><HowToPlay /></MemoryRouter>);
  const stats = document.getElementById('stats') as HTMLElement;
  expect(stats.textContent).toContain('The three stats');
  const scrollIntoView = vi.fn();
  stats.scrollIntoView = scrollIntoView;

  fireEvent.click(screen.getByRole('button', { name: 'the stat that fits' }));
  expect(scrollIntoView).toHaveBeenCalledWith({ block: 'start' });
});
