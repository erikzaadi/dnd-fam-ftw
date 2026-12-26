import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { CharacterPopup } from './CharacterPopup';
import type { Character } from '../types';

vi.mock('../lib/api', () => ({
  imgSrc: (url: string | null | undefined) => url ?? '/images/default_scene.webp',
}));

const character: Character = {
  id: 'brom',
  name: 'Brom',
  class: 'Warrior',
  species: 'Human',
  quirk: 'Always polishes his shield',
  hp: 10,
  max_hp: 10,
  status: 'active',
  avatarUrl: '/images/brom.png',
  stats: { might: 3, magic: 1, mischief: 1 },
  inventory: [],
  buffs: [
    {
      id: 'blessed',
      name: 'Blessed',
      kind: 'buff',
      description: 'A warm glow steadies Brom.',
      statBonuses: { might: 1 },
      remainingTurns: 2,
    },
    {
      id: 'jinxed',
      name: 'Jinxed',
      kind: 'curse',
      description: 'Bad luck clings to Brom.',
      statBonuses: { mischief: -1 },
      remainingUses: 1,
    },
  ],
};

describe('CharacterPopup', () => {
  it('shows active effects in character details', () => {
    render(
      <CharacterPopup
        character={character}
        onClose={vi.fn()}
        onAvatarClick={vi.fn()}
      />
    );

    expect(screen.getByText('Effects')).toBeInTheDocument();
    expect(screen.getByText('Blessed +1 Might · 2 turns')).toBeInTheDocument();
    expect(screen.getByText('Jinxed -1 Mischief · 1 use')).toBeInTheDocument();
  });

  it('shows level and XP progress in long-lived adventures', () => {
    render(<CharacterPopup character={{ ...character, level: 3, xp: 400 }} showProgress onClose={vi.fn()} onAvatarClick={vi.fn()} />);

    expect(screen.getByText('Level 3')).toBeInTheDocument();
    expect(screen.getByText('50 / 300 XP')).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: 'XP to next level' })).toHaveAttribute('aria-valuenow', '50');
  });

  it('hides the level in one-evening adventures', () => {
    render(<CharacterPopup character={{ ...character, level: 3, xp: 400 }} onClose={vi.fn()} onAvatarClick={vi.fn()} />);

    expect(screen.queryByTestId('hero-level')).not.toBeInTheDocument();
  });

  it('shows the Ten-acious title without a progress bar at level 10', () => {
    render(<CharacterPopup character={{ ...character, level: 10, xp: 5000 }} showProgress onClose={vi.fn()} onAvatarClick={vi.fn()} />);

    expect(screen.getByText('Level 10, Ten-acious')).toBeInTheDocument();
    expect(screen.queryByText('Max level')).not.toBeInTheDocument();
    expect(screen.queryByText(/XP$/)).not.toBeInTheDocument();
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
  });

  it('shows no title below level 10', () => {
    render(<CharacterPopup character={{ ...character, level: 9, xp: 3700 }} showProgress onClose={vi.fn()} onAvatarClick={vi.fn()} />);

    expect(screen.getByText('Level 9')).toBeInTheDocument();
    expect(screen.queryByText(/Ten-acious/)).not.toBeInTheDocument();
  });

  it('treats a hero without XP as level 1', () => {
    render(<CharacterPopup character={character} showProgress onClose={vi.fn()} onAvatarClick={vi.fn()} />);

    expect(screen.getByText('Level 1')).toBeInTheDocument();
    expect(screen.getByText('0 / 50 XP')).toBeInTheDocument();
  });

  it('shows traits in long-lived adventures, marking the ones that help the party', () => {
    const traits = [
      { name: 'Shield Wall', description: 'Brom steps in front of a friend.', support: true },
      { name: 'Iron Grip', description: 'Hard to disarm.' },
    ];
    render(<CharacterPopup character={{ ...character, level: 6, xp: 1500, traits }} showProgress onClose={vi.fn()} onAvatarClick={vi.fn()} />);

    expect(screen.getByText('Traits')).toBeInTheDocument();
    expect(screen.getByText('Shield Wall')).toBeInTheDocument();
    expect(screen.getByText('Brom steps in front of a friend.')).toBeInTheDocument();
    expect(screen.getByText('Iron Grip')).toBeInTheDocument();
    expect(screen.getAllByText('Helps the party')).toHaveLength(1);
  });

  it('says what each trait does and when, and nothing for a trait without an effect', () => {
    const traits = [
      { name: 'Shield Wall', description: 'Brom steps in front of a friend.', support: true, effect: { kind: 'support' as const, support: 'heal' as const, target: 'ally' as const, amount: 2 } },
      { name: 'Frost Hide', description: 'Cold rolls off Brom.', effect: { kind: 'school_protection' as const, school: 'frost' as const, amount: 2 } },
      { name: 'Iron Grip', description: 'Hard to disarm.' },
    ];
    render(<CharacterPopup character={{ ...character, level: 6, xp: 1500, traits }} showProgress onClose={vi.fn()} onAvatarClick={vi.fn()} />);

    expect(screen.getAllByTestId('trait-when').map(line => line.textContent)).toEqual([
      'Adds +2 healing when Brom heals a teammate. Works on a successful roll.',
      'Brom takes 2 less frost damage.',
    ]);
  });

  it('says what each offered trait does before the player picks', () => {
    const traitOffer = { level: 3, options: [{ name: 'Ember Swing', description: 'Sparks fly.', effect: { kind: 'school_damage' as const, school: 'fire' as const, bonus: 2 } }] };
    render(<CharacterPopup character={{ ...character, level: 3, xp: 400, traitOffer }} showProgress onPickTrait={vi.fn()} onClose={vi.fn()} onAvatarClick={vi.fn()} />);

    expect(screen.getByTestId('trait-offer')).toHaveTextContent('Adds +2 damage when Brom hits with fire. Works on a successful roll.');
  });

  it('hides traits in one-evening adventures and when a hero has none', () => {
    const traits = [{ name: 'Shield Wall', description: 'Brom steps in front of a friend.' }];
    const { unmount } = render(<CharacterPopup character={{ ...character, traits }} onClose={vi.fn()} onAvatarClick={vi.fn()} />);
    expect(screen.queryByTestId('hero-traits')).not.toBeInTheDocument();
    unmount();

    render(<CharacterPopup character={character} showProgress onClose={vi.fn()} onAvatarClick={vi.fn()} />);
    expect(screen.queryByTestId('hero-traits')).not.toBeInTheDocument();
  });

  it('lets a player pick a trait from the offer in long-lived adventures', async () => {
    const traitOffer = {
      level: 3,
      options: [
        { name: 'Shield Wall', description: 'Brom steps in front of a friend.', support: true },
        { name: 'Iron Grip', description: 'Hard to disarm.' },
        { name: 'Battle Cry', description: 'A shout that startles foes.' },
      ],
    };
    const onPickTrait = vi.fn().mockResolvedValue(null);
    render(<CharacterPopup character={{ ...character, level: 3, xp: 400, traitOffer }} showProgress onPickTrait={onPickTrait} onClose={vi.fn()} onAvatarClick={vi.fn()} />);

    expect(screen.getByText('Choose a new trait')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Pick Iron Grip' }));

    await waitFor(() => expect(onPickTrait).toHaveBeenCalledWith('brom', 'Iron Grip'));
  });

  it('shows why a pick failed', async () => {
    const traitOffer = { level: 10, options: [{ name: 'Unbreakable', description: 'Brom never gives up.' }] };
    const onPickTrait = vi.fn().mockResolvedValue('That trait was not offered to this hero.');
    render(<CharacterPopup character={{ ...character, level: 10, xp: 5000, traitOffer }} showProgress onPickTrait={onPickTrait} onClose={vi.fn()} onAvatarClick={vi.fn()} />);

    expect(screen.getByText('A signature trait is ready')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Pick Unbreakable' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('That trait was not offered to this hero.');
  });

  it('hides the trait picker in one-evening adventures', () => {
    const traitOffer = { level: 3, options: [{ name: 'Iron Grip', description: 'Hard to disarm.' }] };
    render(<CharacterPopup character={{ ...character, traitOffer }} onPickTrait={vi.fn()} onClose={vi.fn()} onAvatarClick={vi.fn()} />);

    expect(screen.queryByTestId('trait-offer')).not.toBeInTheDocument();
  });

  it('switches who plays the hero between turns and shows the server\'s error', async () => {
    const onChangePlayer = vi.fn().mockResolvedValue('A party needs at least one hero the family plays.');
    render(<CharacterPopup character={character} onClose={vi.fn()} onAvatarClick={vi.fn()} onChangePlayer={onChangePlayer} />);

    fireEvent.click(screen.getByRole('radio', { name: 'The AI' }));

    expect(onChangePlayer).toHaveBeenCalledWith('brom', { playedBy: 'ai', aiRole: 'helper' });
    expect(await screen.findByRole('alert')).toHaveTextContent('A party needs at least one hero the family plays.');
  });

  it('keeps the switch disabled while a turn resolves, and shows the AI badge on an AI hero', () => {
    const onChangePlayer = vi.fn();
    render(<CharacterPopup character={{ ...character, playedBy: 'ai', aiRole: 'tank' }} onClose={vi.fn()} onAvatarClick={vi.fn()} onChangePlayer={onChangePlayer} playerChangeDisabled />);

    expect(screen.getByRole('img', { name: 'Played by the AI, Tank' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('radio', { name: 'Our family' }));
    expect(onChangePlayer).not.toHaveBeenCalled();
  });

  it('has no switch where the hero cannot be changed', () => {
    render(<CharacterPopup character={character} onClose={vi.fn()} onAvatarClick={vi.fn()} />);

    expect(screen.queryByTestId('hero-player-switch')).not.toBeInTheDocument();
    expect(screen.getByTestId('hero-played-by')).toHaveTextContent('Played by your family');
    expect(screen.queryByRole('button', { name: /Change who plays/ })).not.toBeInTheDocument();
  });

  it('says near the top who plays the hero', () => {
    const { rerender } = render(<CharacterPopup character={character} onClose={vi.fn()} onAvatarClick={vi.fn()} onChangePlayer={vi.fn()} />);
    expect(screen.getByTestId('hero-played-by')).toHaveTextContent('Played by your family');

    rerender(<CharacterPopup character={{ ...character, playedBy: 'ai', aiRole: 'healer' }} onClose={vi.fn()} onAvatarClick={vi.fn()} onChangePlayer={vi.fn()} />);
    expect(screen.getByTestId('hero-played-by')).toHaveTextContent('Played by the AI (Healer)');
  });

  it('moves focus to the Who plays this hero? picker from Change', () => {
    render(<CharacterPopup character={{ ...character, playedBy: 'ai', aiRole: 'tank' }} onClose={vi.fn()} onAvatarClick={vi.fn()} onChangePlayer={vi.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: 'Change who plays Brom' }));

    expect(screen.getByRole('radio', { name: 'The AI' })).toHaveFocus();
  });

  it('focuses the picker itself when the switch waits for a turn', () => {
    render(<CharacterPopup character={character} onClose={vi.fn()} onAvatarClick={vi.fn()} onChangePlayer={vi.fn()} playerChangeDisabled />);

    fireEvent.click(screen.getByRole('button', { name: 'Change who plays Brom' }));

    expect(screen.getByTestId('hero-player-switch')).toHaveFocus();
  });
});
