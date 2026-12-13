import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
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

  it('renders nothing without a level-up', () => {
    render(<LevelUpCelebration levelUp={null} onDismiss={vi.fn()} />);
    expect(screen.queryByTestId('level-up-celebration')).not.toBeInTheDocument();
  });
});
