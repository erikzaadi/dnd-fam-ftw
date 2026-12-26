import { useActionPreferences } from '../../hooks/useActionPreferences';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { GearPopover } from './SessionHud';
import type { AudioSettings } from '../../audio/audioTypes';

const audioSettings = { enabled: false, musicEnabled: false, masterMuted: false } as unknown as AudioSettings;

const renderGear = (onShowShortcuts?: () => void) => {
  const onOpenChange = vi.fn();
  const Gear = () => (
    <MemoryRouter>
      <GearPopover
        preferences={useActionPreferences()}
        savingsMode={false}
        onToggleSavingsMode={vi.fn()}
        audioSettings={audioSettings}
        onMuteToggle={vi.fn()}
        open
        onOpenChange={onOpenChange}
        onShowShortcuts={onShowShortcuts}
      />
    </MemoryRouter>
  );
  render(<Gear />);
  return { onOpenChange };
};

describe('GearPopover keyboard shortcuts entry', () => {
  it('opens the shortcuts overlay and closes the menu', () => {
    const onShowShortcuts = vi.fn();
    const { onOpenChange } = renderGear(onShowShortcuts);
    fireEvent.click(screen.getByText('Keyboard shortcuts [?]'));
    expect(onShowShortcuts).toHaveBeenCalledTimes(1);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('shows the entry only with a mouse or trackpad', () => {
    renderGear(vi.fn());
    expect(screen.getByTestId('gear-shortcuts-item').className).toContain('hidden');
    expect(screen.getByTestId('gear-shortcuts-item').className).toContain('[@media(hover:hover)_and_(pointer:fine)]:block');
  });

  it('has no entry without a handler', () => {
    renderGear();
    expect(screen.queryByText('Keyboard shortcuts [?]')).not.toBeInTheDocument();
  });
});

it('persists the dock toggles under the original viewer keys', () => {
  localStorage.clear();
  renderGear();
  for (const [label, key, next] of [
    ['Ask before sending', 'always-confirm', 'true'],
    ['Show the numbers', 'show-numbers', 'false'],
  ]) {
    const button = screen.getByRole('button', { name: new RegExp(label) });
    fireEvent.click(button);
    expect(button).toHaveAttribute('aria-pressed', next);
    expect(localStorage.getItem('dnd-fam-ftw:action-dock:' + key)).toBe(next);
  }
});
