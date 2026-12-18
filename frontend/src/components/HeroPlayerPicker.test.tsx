import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { AiHeroBadge, HeroPlayerPicker } from './HeroPlayerPicker';
import { heroPlayerValue, type HeroPlayerValue } from '../lib/heroPlayer';

const Harness = ({ initial, onChange }: { initial: HeroPlayerValue; onChange?: (value: HeroPlayerValue) => void }) => {
  const [value, setValue] = useState(initial);
  return (
    <form data-testid="form">
      <HeroPlayerPicker value={value} withFormInputs onChange={next => {
        setValue(next);
        onChange?.(next);
      }} />
    </form>
  );
};

const formValues = () => Object.fromEntries(new FormData(screen.getByTestId('form') as HTMLFormElement).entries());

describe('HeroPlayerPicker', () => {
  it('starts on the family, with no role picker and no role submitted', () => {
    render(<Harness initial={heroPlayerValue(null)} />);

    expect(screen.getByRole('radio', { name: 'Our family' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.queryByRole('radiogroup', { name: 'AI hero role' })).not.toBeInTheDocument();
    expect(formValues()).toEqual({ playedBy: 'family' });
  });

  it('shows the roles with their one-line description and the budget note once the AI plays', () => {
    const onChange = vi.fn();
    render(<Harness initial={heroPlayerValue(null)} onChange={onChange} />);

    fireEvent.click(screen.getByRole('radio', { name: 'The AI' }));

    expect(onChange).toHaveBeenLastCalledWith({ playedBy: 'ai', aiRole: 'helper' });
    expect(screen.getByRole('radio', { name: /Healer.*Keeps the family on their feet/ })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /Tank.*Steps in front of danger/ })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /Helper.*Sets up the family heroes/ })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByText(/same daily budget as yours/)).toBeInTheDocument();
    expect(formValues()).toEqual({ playedBy: 'ai', aiRole: 'helper' });
  });

  it('picks a role and submits it', () => {
    render(<Harness initial={{ playedBy: 'ai', aiRole: 'helper' }} />);

    fireEvent.click(screen.getByRole('radio', { name: /Healer/ }));

    expect(screen.getByRole('radio', { name: /Healer/ })).toHaveAttribute('aria-checked', 'true');
    expect(formValues()).toEqual({ playedBy: 'ai', aiRole: 'healer' });
  });

  it('cannot be changed while disabled', () => {
    const onChange = vi.fn();
    render(<HeroPlayerPicker value={heroPlayerValue(null)} onChange={onChange} disabled />);

    fireEvent.click(screen.getByRole('radio', { name: 'The AI' }));

    expect(onChange).not.toHaveBeenCalled();
  });
});

describe('AiHeroBadge', () => {
  it('names the role for screen readers', () => {
    render(<AiHeroBadge role="tank" />);

    expect(screen.getByRole('img', { name: 'Played by the AI, Tank' })).toHaveTextContent('AI');
  });
});
