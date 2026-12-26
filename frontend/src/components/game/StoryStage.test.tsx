import { act, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { reportSpeech, saveTyping, showAllNarration, splitSentences, useTypedText } from '../../lib/useTypedText';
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

const FIRST = 'The gate creaks open at last. ';
const SECOND = 'Cold air rolls out over the whole party. ';
const TALE = `${FIRST}${SECOND}Something laughs in the dark.`;

it('shows a sentence at a time and starts over on a new turn', () => {
  vi.useFakeTimers();
  const { result, rerender } = renderHook(id => useTypedText(TALE, id), { initialProps: 1 });
  expect(result.current).toBe(FIRST);
  // Short sentences still hold for the shortest pause.
  act(() => vi.advanceTimersByTime(999));
  expect(result.current).toBe(FIRST);
  act(() => vi.advanceTimersByTime(1));
  expect(result.current).toBe(FIRST + SECOND);
  act(() => vi.advanceTimersByTime(1000));
  expect(result.current).toBe(TALE);
  rerender(2);
  expect(result.current).toBe(FIRST);
});

it('pauses by length, never longer than three seconds', () => {
  vi.useFakeTimers();
  const sentence = (length: number) => `${'A'.repeat(length - 2)}. `;
  const { result } = renderHook(() => useTypedText(`${sentence(100)}${sentence(400)}The end of a long tale.`, 1));
  act(() => vi.advanceTimersByTime(1999));
  expect(result.current).toHaveLength(100);
  act(() => vi.advanceTimersByTime(1));
  expect(result.current).toHaveLength(500);
  act(() => vi.advanceTimersByTime(3000));
  expect(result.current).toMatch(/tale\.$/);
});

it('follows the voice, and carries on when its reports stop', () => {
  vi.useFakeTimers();
  const { result } = renderHook(() => useTypedText(TALE, 1));
  for (let i = 0; i < 5; i++) {
    act(() => {
      reportSpeech(TALE, 0.1);
      vi.advanceTimersByTime(900);
    });
  }
  expect(result.current).toBe(FIRST);
  act(() => reportSpeech(TALE, FIRST.length / TALE.length));
  expect(result.current).toBe(FIRST + SECOND);
  act(() => vi.advanceTimersByTime(1000));
  expect(result.current).toBe(TALE);
});

it('shows everything once the voice ends or the story opens fullscreen', () => {
  const { result } = renderHook(() => useTypedText(TALE, 1));
  act(() => showAllNarration(TALE));
  expect(result.current).toBe(TALE);
});

describe.each(['Intl.Segmenter', 'the fallback'])('splitting sentences with %s', mode => {
  beforeEach(() => {
    if (mode === 'the fallback') {
      vi.stubGlobal('Intl', {});
    }
  });

  it.each([
    ['English', ['The old bridge groans loudly. ', 'Do you dare to cross it now? ', 'The troll waits below!']],
    ['Hebrew', ['השער הישן נפתח לאט בחריקה. ', 'האם תעזו להיכנס אל החושך? ', 'משהו צוחק שם בפנים!']],
    ['Swedish', ['Den gamla porten öppnas långsamt. ', 'Vågar ni gå in i mörkret nu? ', 'Något skrattar där inne!']],
    ['dialogue', ['"Run!" she said, and the lamp went out. ', '“We have to leave this place now!” ', 'Nobody argued with her.']],
    ['line breaks', ['The first line has no full stop\n', 'The second line has none either']],
    ['no sentence end', ['a long road winds on into the misty hills']],
  ])('splits %s', (_name, sentences) => {
    expect(splitSentences(sentences.join(''))).toEqual(sentences);
  });
});

it.each(['older', 'reload', 'disabled', 'reduced', 'new'])('renders a %s turn', mode => {
  saveTyping(mode !== 'disabled');
  vi.stubGlobal('matchMedia', () => ({ matches: mode === 'reduced' }));
  const history = [{ id: 1, narration: 'Old tale' }, { id: 2, narration: TALE }] as TurnResult[];
  render(<StoryStage history={history} viewedTurnIdx={mode === 'older' ? 0 : 1}
    freshTurn={mode === 'reload' ? undefined : 2} imageLoading={false}
    ttsSettings={{} as TtsSettings} hasTts={false} focusRequest={0}
    onFullscreenImage={vi.fn()} onFullscreenNarration={vi.fn()} />);
  const full = screen.getByText(mode === 'older' ? 'Old tale' : TALE);
  expect(full.classList.contains('sr-only')).toBe(mode === 'new');
});

const stage = (props: Partial<Parameters<typeof StoryStage>[0]>) => (
  <StoryStage history={[{ id: 1, narration: 'Old tale' }, { id: 2, narration: TALE }] as TurnResult[]} viewedTurnIdx={1}
    imageLoading={false} ttsSettings={{} as TtsSettings} hasTts={false} focusRequest={0}
    onFullscreenImage={vi.fn()} onFullscreenNarration={vi.fn()} {...props} />
);

it('says the scene is shown only once a fresh turn has all been shown', () => {
  vi.useFakeTimers();
  const onSceneShown = vi.fn();
  render(stage({ freshTurn: 2, onSceneShown }));
  act(() => vi.advanceTimersByTime(1500));
  expect(onSceneShown).not.toHaveBeenCalled();
  act(() => vi.advanceTimersByTime(500));
  expect(onSceneShown).toHaveBeenCalledTimes(1);
  expect(onSceneShown).toHaveBeenCalledWith(2);
});

it('says the scene is shown at once with the reveal off, and never for an older turn', () => {
  saveTyping(false);
  const onSceneShown = vi.fn();
  const { rerender } = render(stage({ freshTurn: 2, viewedTurnIdx: 0, onSceneShown }));
  expect(onSceneShown).not.toHaveBeenCalled();
  rerender(stage({ freshTurn: 2, onSceneShown }));
  expect(onSceneShown).toHaveBeenCalledWith(2);
});
