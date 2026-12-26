import { render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { CharacterImportModal } from './CharacterImportModal';
import type { Character } from '../types';

vi.mock('../lib/api', () => ({
  imgSrc: (url: string | null | undefined) => url ?? '/images/default_scene.webp',
}));

const hero = (overrides: Partial<Character>): Character => ({
  id: 'tumble',
  name: 'Tumble',
  class: 'Bard',
  species: 'Halfling',
  quirk: 'Hums',
  hp: 10,
  max_hp: 10,
  status: 'active',
  stats: { might: 1, magic: 2, mischief: 3 },
  inventory: [],
  ...overrides,
});

describe('CharacterImportModal', () => {
  it('shows each hero\'s level and traits with what they do', () => {
    const characters = [
      hero({
        level: 4,
        traits: [
          { name: 'Tale of Tumble', description: 'A lively story.', support: true, effect: { kind: 'support', support: 'heal', target: 'ally', amount: 2 } },
          { name: 'Old Trick', description: 'From before effects.' },
        ],
      }),
      hero({ id: 'brom', name: 'Brom' }),
    ];
    render(<CharacterImportModal characters={characters} onImport={vi.fn()} onClose={vi.fn()} loading={false} />);

    expect(screen.getAllByTestId('import-hero-level').map(level => level.textContent)).toEqual(['Level 4', 'Level 1']);
    const traits = screen.getAllByTestId('import-hero-traits');
    expect(traits).toHaveLength(1);
    expect(within(traits[0]).getByText('Tale of Tumble')).toBeInTheDocument();
    expect(within(traits[0]).getByText('Old Trick')).toBeInTheDocument();
    expect(within(traits[0]).getAllByTestId('trait-when').map(line => line.textContent)).toEqual(['Adds +2 healing when Tumble heals a teammate. Works on a successful roll.']);
  });
});
