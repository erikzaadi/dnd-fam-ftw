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
});
