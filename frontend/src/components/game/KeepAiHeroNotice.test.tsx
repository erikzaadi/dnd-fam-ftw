import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Character } from '../../types';
import { KeepAiHeroNotice } from './KeepAiHeroNotice';

const hero = {
  id: 'ai-1', name: 'Thessaly', class: 'Cleric', species: 'Elf', quirk: 'Hums', hp: 10, max_hp: 10,
  status: 'active', stats: { might: 1, magic: 3, mischief: 1 }, inventory: [], avatarUrl: '', playedBy: 'ai', aiRole: 'healer',
} as Character;

describe('KeepAiHeroNotice', () => {
  it('waits while a preview or turn runs', () => {
    const onKeep = vi.fn();
    render(<KeepAiHeroNotice hero={hero} disabled onKeep={onKeep} />);

    const button = screen.getByRole('button', { name: 'Play Thessaly from now on' });
    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(onKeep).not.toHaveBeenCalled();
  });
});
