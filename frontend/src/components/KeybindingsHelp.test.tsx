import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { KeybindingsHelp } from './KeybindingsHelp';

const BINDINGS = [{
  bindings: [
    { key: '1', action: 'First action' },
    { key: '2', action: 'Second action' },
  ],
}];

describe('KeybindingsHelp', () => {
  it('renders all bindings', () => {
    render(<KeybindingsHelp sections={BINDINGS} onClose={() => {}} />);
    expect(screen.getByText('1')).toBeInTheDocument();
    expect(screen.getByText('First action')).toBeInTheDocument();
    expect(screen.getByText('2')).toBeInTheDocument();
    expect(screen.getByText('Second action')).toBeInTheDocument();
  });

  it('shows section titles above their rows', () => {
    render(
      <KeybindingsHelp
        sections={[
          { title: 'Party', bindings: [{ key: 'p', action: 'Focus the party box' }] },
          { title: 'View', bindings: [{ key: 'f', action: 'Fullscreen image' }] },
        ]}
        onClose={() => {}}
      />,
    );
    expect(screen.getByRole('heading', { name: 'Party' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'View' })).toBeInTheDocument();
    expect(screen.getByText('Fullscreen image')).toBeInTheDocument();
  });

  it('calls onClose when Escape is pressed', () => {
    const onClose = vi.fn();
    render(<KeybindingsHelp sections={BINDINGS} onClose={onClose} />);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalled();
  });

  it('calls onClose when ? is pressed', () => {
    const onClose = vi.fn();
    render(<KeybindingsHelp sections={BINDINGS} onClose={onClose} />);
    fireEvent.keyDown(window, { key: '?' });
    expect(onClose).toHaveBeenCalled();
  });

  it('calls onClose when backdrop is clicked', () => {
    const onClose = vi.fn();
    const { container } = render(<KeybindingsHelp sections={BINDINGS} onClose={onClose} />);
    fireEvent.click(container.firstElementChild!);
    expect(onClose).toHaveBeenCalled();
  });

  it('does not close when inner panel is clicked', () => {
    const onClose = vi.fn();
    render(<KeybindingsHelp sections={BINDINGS} onClose={onClose} />);
    fireEvent.click(screen.getByText('Keyboard Shortcuts'));
    expect(onClose).not.toHaveBeenCalled();
  });
});
