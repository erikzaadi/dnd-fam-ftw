import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Character } from '../../types';
import { LevelUpCelebration } from './LevelUpCelebration';

const pip = { heroId: 'pip', name: 'Pip', level: 4, maxLevel: false };

describe('LevelUpCelebration', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows the hero and their new level, and a tap anywhere dismisses it', () => {
    const onDismiss = vi.fn();
    render(<LevelUpCelebration levelUp={pip} onDismiss={onDismiss} autoDismissMs={0} />);

    expect(screen.getByText('Pip reached level 4!')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('level-up-celebration'));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('gives level 10 a bigger card with the Ten-acious title', () => {
    render(<LevelUpCelebration levelUp={{ ...pip, level: 10, maxLevel: true }} onDismiss={vi.fn()} autoDismissMs={0} />);

    expect(screen.getByText('Pip is now Ten-acious!')).toBeInTheDocument();
    expect(screen.getByText('Level 10, the highest there is')).toBeInTheDocument();
  });

  it('offers Next while more level-ups wait', () => {
    const onDismiss = vi.fn();
    render(<LevelUpCelebration levelUp={pip} remaining={1} onDismiss={onDismiss} autoDismissMs={0} />);

    fireEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('moves on by itself after a while', () => {
    vi.useFakeTimers();
    const onDismiss = vi.fn();
    render(<LevelUpCelebration levelUp={pip} onDismiss={onDismiss} autoDismissMs={5000} />);

    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  describe('with a new trait', () => {
    const levelThree = { ...pip, level: 3 };
    const hero: Character = {
      id: 'pip', name: 'Pip', class: 'Rogue', species: 'Halfling', quirk: 'Hums', hp: 10, max_hp: 10, status: 'active',
      stats: { might: 1, magic: 1, mischief: 3 }, inventory: [], level: 3,
    };
    const offered: Character = { ...hero, traitOffer: { level: 3, options: [
      { name: 'Quick Feet', description: 'First to dash.' },
      { name: 'Patch Up', description: 'Tends scrapes.', support: true, effect: { kind: 'support', support: 'heal', target: 'ally', amount: 1 } },
      { name: 'Loud Lute', description: 'Songs that sting.' },
    ] } };
    const card = (props: Partial<Parameters<typeof LevelUpCelebration>[0]>) => (
      <LevelUpCelebration levelUp={levelThree} onDismiss={vi.fn()} autoDismissMs={1000} onPickTrait={vi.fn().mockResolvedValue(null)} {...props} />
    );

    it('picks on the card, shows the picked trait for a moment, then moves on', async () => {
      vi.useFakeTimers();
      const onDismiss = vi.fn();
      const onPickTrait = vi.fn().mockResolvedValue(null);
      render(card({ hero: offered, onDismiss, onPickTrait }));
      expect(screen.getByText('Helps the party')).toBeInTheDocument();
      expect(screen.getByTestId('trait-offer')).toHaveTextContent('Adds +1 healing when Pip heals a teammate.');
      act(() => {
        vi.advanceTimersByTime(60_000);
      });
      fireEvent.click(screen.getByText('Songs that sting.'));
      expect(onDismiss).not.toHaveBeenCalled();

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Pick Patch Up' }));
      });
      expect(onPickTrait).toHaveBeenCalledExactlyOnceWith('pip', 'Patch Up');
      expect(screen.getByText('Pip learned Patch Up!')).toBeInTheDocument();
      expect(screen.getByTestId('trait-when')).toHaveTextContent('Adds +1 healing when Pip heals a teammate.');
      expect(screen.queryByTestId('trait-offer')).not.toBeInTheDocument();
      expect(onDismiss).not.toHaveBeenCalled();
      act(() => {
        vi.advanceTimersByTime(3000);
      });
      expect(onDismiss).toHaveBeenCalledTimes(1);
    });

    it('waits for a late offer and shows it in place', () => {
      vi.useFakeTimers();
      const onDismiss = vi.fn();
      const { rerender } = render(card({ hero, onDismiss }));
      expect(screen.getByText('A new trait is on its way...')).toBeInTheDocument();
      act(() => {
        vi.advanceTimersByTime(60_000);
      });
      expect(onDismiss).not.toHaveBeenCalled();

      rerender(card({ hero: offered, onDismiss }));
      expect(screen.queryByText('A new trait is on its way...')).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Pick Quick Feet' })).toBeInTheDocument();
    });

    it('closes with Pick later, with or without an offer, even when more heroes wait', () => {
      const onDismiss = vi.fn();
      const { rerender } = render(card({ hero, onDismiss, remaining: 2 }));
      fireEvent.click(screen.getByRole('button', { name: 'Pick later' }));
      rerender(card({ hero: offered, onDismiss, remaining: 2 }));
      fireEvent.click(screen.getByRole('button', { name: 'Pick later' }));
      expect(onDismiss).toHaveBeenCalledTimes(2);
    });

    it('shows why a pick was refused and keeps the offer', async () => {
      const onDismiss = vi.fn();
      render(card({ hero: offered, onDismiss, onPickTrait: vi.fn().mockResolvedValue('An action is still being resolved.') }));
      fireEvent.click(screen.getByRole('button', { name: 'Pick Patch Up' }));
      expect(await screen.findByRole('alert')).toHaveTextContent('An action is still being resolved.');
      expect(screen.getByRole('button', { name: 'Pick Patch Up' })).toBeEnabled();
      expect(onDismiss).not.toHaveBeenCalled();
    });

    it('names the granted signature trait at level 10, with nothing to pick', () => {
      const levelTen = { ...pip, level: 10, maxLevel: true };
      const traits = [3, 6, 9].map(level => ({ name: `Trait ${level}`, description: 'Earned.', level }));
      const { rerender } = render(card({ levelUp: levelTen, hero: { ...hero, level: 10, traits } }));
      expect(screen.getByText('A new trait is on its way...')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Hooray!' })).toBeInTheDocument();

      rerender(card({ levelUp: levelTen, hero: { ...hero, level: 10, traits: [...traits, { name: 'Endless Picnic', description: 'Feeds a town.', level: 10 }] } }));
      expect(screen.getByText('Pip earned the signature trait Endless Picnic')).toBeInTheDocument();
      expect(screen.getByText('Feeds a town.')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /^Pick/ })).not.toBeInTheDocument();
    });
  });

  it('renders nothing without a level-up', () => {
    render(<LevelUpCelebration levelUp={null} onDismiss={vi.fn()} />);
    expect(screen.queryByTestId('level-up-celebration')).not.toBeInTheDocument();
  });
});
