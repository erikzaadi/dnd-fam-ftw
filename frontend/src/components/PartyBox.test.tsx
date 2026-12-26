import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { PartyBox } from './PartyBox';
import type { Character } from '../types';

vi.mock('../lib/api', () => ({
  imgSrc: (url: string | null | undefined) => url ?? '/images/default_scene.webp',
  pulseSyncDelay: () => '0ms',
}));

const hero = (id: string, traitOffer?: Character['traitOffer']): Character => ({
  id,
  name: id,
  class: 'Rogue',
  species: 'Halfling',
  quirk: 'Hums',
  hp: 10,
  max_hp: 10,
  status: 'active',
  stats: { might: 1, magic: 1, mischief: 3 },
  inventory: [],
  avatarUrl: `/images/${id}.png`,
  ...(traitOffer && { traitOffer }),
});

const offer = { level: 3, options: [{ name: 'Quick Feet', description: 'Fast.' }] };

describe('PartyBox', () => {
  it('marks heroes with a trait to pick in long-lived adventures', () => {
    render(<PartyBox party={[hero('Pip', offer), hero('Zara')]} activeCharacterId="Pip" onCharacterClick={vi.fn()} showTraitOffers />);

    expect(screen.getAllByTestId('trait-offer-badge')).toHaveLength(1);
    expect(screen.getByRole('button', { name: /^Pip .*New trait to pick/ })).toBeInTheDocument();
  });

  it('shows no trait marker outside long-lived adventures', () => {
    render(<PartyBox party={[hero('Pip', offer)]} activeCharacterId="Pip" onCharacterClick={vi.fn()} />);

    expect(screen.queryByTestId('trait-offer-badge')).not.toBeInTheDocument();
  });

  it('marks AI heroes with a small badge naming the role, and family heroes with none', () => {
    render(<PartyBox party={[hero('Pip'), { ...hero('Tamsin'), playedBy: 'ai', aiRole: 'healer' }]} activeCharacterId="Pip" onCharacterClick={vi.fn()} />);

    expect(screen.getAllByTestId('ai-hero-badge')).toHaveLength(1);
    expect(screen.getByRole('img', { name: 'Played by the AI, Healer' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Tamsin \(AI hero\)/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Pip - / })).toBeInTheDocument();
  });

  // Keyboard focus rings are not part of the look at rest, so they are left out.
  const restingClasses = (el: HTMLElement): string[] =>
    Array.from(el.classList).filter(cls => !cls.startsWith('focus-visible:'));

  it('marks the active hero in violet, not on the HP colors, and keeps the HP border', () => {
    render(<PartyBox party={[{ ...hero('Thrull'), hp: 14, max_hp: 14, playedBy: 'ai' }, hero('Zara')]} activeCharacterId="Thrull" onCharacterClick={vi.fn()} />);

    const activeButton = screen.getByRole('button', { name: /^Thrull / });
    const activeImg = screen.getByAltText('Thrull');
    expect(activeImg).toHaveClass('border-green-500', 'animate-active-pulse');
    expect(activeButton).toHaveClass('2xl:ring-violet-400');
    for (const cls of [...restingClasses(activeButton), ...restingClasses(activeImg)]) {
      expect(cls).not.toMatch(/amber|yellow/);
    }

    const otherButton = screen.getByRole('button', { name: /^Zara / });
    const otherImg = screen.getByAltText('Zara');
    expect(otherButton.className).not.toMatch(/violet/);
    expect(otherImg).not.toHaveClass('animate-active-pulse');
    expect(otherImg).toHaveClass('border-green-500');
  });

  it('updates the active hero HP border when the hero is healed', () => {
    const party = (hp: number) => [{ ...hero('Thrull'), hp, max_hp: 14 }];
    const { rerender } = render(<PartyBox party={party(3)} activeCharacterId="Thrull" onCharacterClick={vi.fn()} />);
    expect(screen.getByAltText('Thrull')).toHaveClass('border-red-500');

    rerender(<PartyBox party={party(14)} activeCharacterId="Thrull" onCharacterClick={vi.fn()} />);
    const img = screen.getByAltText('Thrull');
    expect(img).toHaveClass('border-green-500');
    expect(img).not.toHaveClass('border-red-500');
  });
});
