import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Character } from '../../types';
import { AiHeroTurnPanel } from './AiHeroTurnPanel';

const hero = { id: 'ai-1', name: 'Bramble', playedBy: 'ai', aiRole: 'healer', inventory: [] } as unknown as Character;

const setup = (props: Partial<Parameters<typeof AiHeroTurnPanel>[0]> = {}) => {
  const onActNow = vi.fn();
  const onTakeOver = vi.fn();
  const onHintChange = vi.fn();
  render(
    <AiHeroTurnPanel hero={hero} secondsLeft={4} disabled={false} error={null} hint="" onHintChange={onHintChange} onHintFocusChange={vi.fn()} onActNow={onActNow} onTakeOver={onTakeOver} {...props} />,
  );
  return { onActNow, onTakeOver, onHintChange };
};

describe('AiHeroTurnPanel', () => {
  it('shows the countdown and both choices', () => {
    const { onActNow, onTakeOver } = setup();
    expect(screen.getByText('Bramble is up, acting in 4')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /act now/i }));
    fireEvent.click(screen.getByRole('button', { name: /i'll play bramble this turn/i }));
    expect(onActNow).toHaveBeenCalledTimes(1);
    expect(onTakeOver).toHaveBeenCalledTimes(1);
  });

  it('shows no number while the scene is still being shown or read, and both choices work', () => {
    const { onActNow, onTakeOver } = setup({ waitingForScene: true });
    expect(screen.getByText("Bramble acts once you've read this")).toBeInTheDocument();
    expect(screen.queryByText(/acting in/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /act now/i }));
    fireEvent.click(screen.getByRole('button', { name: /i'll play bramble this turn/i }));
    expect(onActNow).toHaveBeenCalledTimes(1);
    expect(onTakeOver).toHaveBeenCalledTimes(1);
  });

  it('waits for a tap when every family hero is down, with no take over', () => {
    const { onActNow } = setup({ secondsLeft: null });
    expect(screen.getByText('Every family hero is down. Bramble waits for you.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /i'll play/i })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /let bramble act/i }));
    expect(onActNow).toHaveBeenCalledTimes(1);
  });

  it('answers its keys', () => {
    const first = setup();
    fireEvent.keyDown(window, { key: 'y' });
    fireEvent.keyDown(window, { key: 't' });
    expect(first.onActNow).toHaveBeenCalledTimes(1);
    expect(first.onTakeOver).toHaveBeenCalledTimes(1);
  });

  it('sends a hint from the button or Enter, and leaves the keys to the field', () => {
    const { onActNow, onTakeOver, onHintChange } = setup({ hint: 'Look after Mia' });
    const field = screen.getByLabelText('Give a hint');
    fireEvent.change(field, { target: { value: 'Look after Mia, maybe' } });
    expect(onHintChange).toHaveBeenCalledWith('Look after Mia, maybe');
    fireEvent.keyDown(field, { key: 'y' });
    fireEvent.keyDown(field, { key: 't' });
    expect(onActNow).not.toHaveBeenCalled();
    expect(onTakeOver).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /act with this hint/i }));
    fireEvent.submit(field);
    expect(onActNow).toHaveBeenCalledTimes(2);
  });

  it('does not act on Enter with no hint', () => {
    const { onActNow } = setup();
    fireEvent.submit(screen.getByLabelText('Give a hint'));
    expect(onActNow).not.toHaveBeenCalled();
  });

  it('opens the field from a Hint button on the phone strip', () => {
    setup({ compact: true });
    expect(screen.queryByLabelText('Give a hint')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Hint' }));
    expect(screen.getByLabelText('Give a hint')).toHaveFocus();
  });

  it('ignores its keys when disabled', () => {
    const { onActNow, onTakeOver } = setup({ disabled: true });
    fireEvent.keyDown(window, { key: 'y' });
    fireEvent.keyDown(window, { key: 't' });
    expect(onActNow).not.toHaveBeenCalled();
    expect(onTakeOver).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /act now/i })).toBeDisabled();
  });

  it('ignores its keys on a copy without shortcuts', () => {
    const { onActNow } = setup({ shortcuts: false });
    fireEvent.keyDown(window, { key: 'y' });
    expect(onActNow).not.toHaveBeenCalled();
  });

  it('shows a refusal', () => {
    setup({ error: 'The realm moved on.' });
    expect(screen.getByText('The realm moved on.')).toBeInTheDocument();
  });
});
