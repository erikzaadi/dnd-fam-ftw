import { render, screen, fireEvent } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Session } from '../types';
import { OriginView } from './OriginView';

const mocks = vi.hoisted(() => ({
  apiFetch: vi.fn(),
}));

vi.mock('../lib/api', () => ({
  apiFetch: mocks.apiFetch,
  imgSrc: (url: string | null | undefined) => url ?? '/images/default_scene.png',
}));
vi.mock('./NarrationTtsButton', () => ({ NarrationTtsButton: () => null }));
vi.mock('../tts/narrationTtsService', () => ({
  narrationTtsService: {
    isNarrationAvailable: () => false,
    speakNarration: vi.fn(),
    stopNarration: vi.fn(),
  },
}));
vi.mock('../tts/useTtsSettings', () => ({
  useTtsSettings: () => ({ settings: { enabled: false } }),
}));

const makeSession = (overrides: Partial<Session>): Session => ({
  id: 's1',
  party: [{ id: 'c1', name: 'Brom' }],
  gameOver: false,
  ...overrides,
} as unknown as Session);

describe('OriginView', () => {
  beforeEach(() => {
    mocks.apiFetch.mockReset();
  });

  it('shows only Begin Adventure once the intro is ready', () => {
    const onEnter = vi.fn();
    render(<OriginView sessionId="s1" session={makeSession({ originStory: 'Long ago...' })} onEnter={onEnter} hasTts={false} />);

    expect(screen.queryByRole('button', { name: /skip/i })).toBeNull();
    const begin = screen.getByRole('button', { name: /begin adventure/i });
    expect(begin).toBeEnabled();
    fireEvent.click(begin);
    expect(onEnter).toHaveBeenCalledTimes(1);
  });

  it('offers Skip while the intro is still being written', () => {
    mocks.apiFetch.mockReturnValue(new Promise(() => {}));
    const onEnter = vi.fn();
    render(<OriginView sessionId="s1" session={makeSession({ originStory: undefined })} onEnter={onEnter} hasTts={false} />);

    expect(screen.getByRole('button', { name: /begin adventure/i })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: /skip/i }));
    expect(onEnter).toHaveBeenCalledTimes(1);
  });

  it('shows View Chronicle and no Begin Adventure for fallen adventures', () => {
    render(<OriginView sessionId="s1" session={makeSession({ originStory: 'Long ago...', gameOver: true })} onEnter={vi.fn()} hasTts={false} />);

    expect(screen.queryByRole('button', { name: /begin adventure/i })).toBeNull();
    expect(screen.queryByRole('button', { name: /skip/i })).toBeNull();
    expect(screen.getByRole('button', { name: /view chronicle/i })).toBeInTheDocument();
  });
});
