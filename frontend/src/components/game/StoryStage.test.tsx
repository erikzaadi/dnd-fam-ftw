import { act, render, renderHook, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { reportSpeech, saveTyping, useTypedText } from '../../lib/useTypedText';
import type { TurnResult } from '../../types';
import type { TtsSettings } from '../../tts/ttsTypes';
import { StoryStage } from './StoryStage';

vi.mock('../NarrationTtsButton', () => ({ NarrationTtsButton: () => null }));
vi.mock('./SceneBackground', () => ({ SceneBackground: () => null }));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear();
});

it('types, follows speech progress, resets and finishes without speech', () => {
  vi.useFakeTimers();
  const { result, rerender } = renderHook(id => useTypedText('abcdefgh', id), { initialProps: 1 });
  expect(result.current).toBe('a');
  act(() => vi.advanceTimersByTime(35));
  expect(result.current).toBe('ab');
  act(() => {
    reportSpeech('abcdefgh', 0.5);
    vi.advanceTimersByTime(400);
  });
  expect(result.current).toBe('abcd');
  act(() => reportSpeech('abcdefgh', 1));
  expect(result.current).toBe('abcdefgh');
  rerender(2);
  expect(result.current).toBe('a');
  act(() => vi.advanceTimersByTime(500));
  expect(result.current).toBe('abcdefgh');
});

it.each(['older', 'reload', 'disabled', 'reduced', 'new'])('renders a %s turn', mode => {
  saveTyping(mode !== 'disabled');
  vi.stubGlobal('matchMedia', () => ({ matches: mode === 'reduced' }));
  const history = [{ id: 1, narration: 'Old tale' }, { id: 2, narration: 'New tale' }] as TurnResult[];
  render(<StoryStage history={history} viewedTurnIdx={mode === 'older' ? 0 : 1}
    freshTurn={mode === 'reload' ? undefined : 2} imageLoading={false}
    ttsSettings={{} as TtsSettings} hasTts={false} focusRequest={0}
    onFullscreenImage={vi.fn()} onFullscreenNarration={vi.fn()} />);
  const full = screen.getByText(mode === 'older' ? 'Old tale' : 'New tale');
  expect(full.classList.contains('sr-only')).toBe(mode === 'new');
});

const stage = (props: Partial<Parameters<typeof StoryStage>[0]>) => (
  <StoryStage history={[{ id: 1, narration: 'Old tale' }, { id: 2, narration: 'New tale' }] as TurnResult[]} viewedTurnIdx={1}
    imageLoading={false} ttsSettings={{} as TtsSettings} hasTts={false} focusRequest={0}
    onFullscreenImage={vi.fn()} onFullscreenNarration={vi.fn()} {...props} />
);

it('says the scene is shown only once a fresh turn has typed out', () => {
  vi.useFakeTimers();
  const onSceneShown = vi.fn();
  render(stage({ freshTurn: 2, onSceneShown }));
  act(() => vi.advanceTimersByTime(35 * 3));
  expect(onSceneShown).not.toHaveBeenCalled();
  act(() => vi.advanceTimersByTime(35 * 10));
  expect(onSceneShown).toHaveBeenCalledTimes(1);
  expect(onSceneShown).toHaveBeenCalledWith(2);
});

it('says the scene is shown at once with typing off, and never for an older turn', () => {
  saveTyping(false);
  const onSceneShown = vi.fn();
  const { rerender } = render(stage({ freshTurn: 2, viewedTurnIdx: 0, onSceneShown }));
  expect(onSceneShown).not.toHaveBeenCalled();
  rerender(stage({ freshTurn: 2, onSceneShown }));
  expect(onSceneShown).toHaveBeenCalledWith(2);
});
