import { useLayoutEffect, useMemo, useState } from 'react';

// After each sentence the next one waits this long per character just shown, within the limits.
const PAUSE_MS_PER_CHARACTER = 20;
const MIN_PAUSE_MS = 1000;
const MAX_PAUSE_MS = 3000;
// A shorter piece ('"Run!"' before 'she said.') joins the next one.
const MIN_SENTENCE_LENGTH = 20;

const KEY = 'typeNarration';
export const typingEnabled = () => localStorage.getItem(KEY) !== 'false';
export const saveTyping = (enabled: boolean) => localStorage.setItem(KEY, String(enabled));

type Progress = { text: string; fraction: number };
export function reportSpeech(text: string, fraction: number) {
  window.dispatchEvent(new CustomEvent<Progress>('narration-progress', { detail: { text, fraction } }));
}
// Ends the reveal of this text, wherever it is on screen.
export const showAllNarration = (text: string) => reportSpeech(text, 1);

// Sentence end, then any closing quotes or brackets, then whitespace; or a line break; or the rest.
const SENTENCE_RE = /[^]*?(?:[.!?…]["'”’»״)\]]*\s+|\n+|$)/g;

// Joined back together, the pieces are always the whole text.
export function splitSentences(text: string): string[] {
  const pieces = 'Segmenter' in Intl
    ? Array.from(new Intl.Segmenter(undefined, { granularity: 'sentence' }).segment(text), part => part.segment)
    : (text.match(SENTENCE_RE) ?? []).filter(Boolean);
  const sentences: string[] = [];
  let short = '';
  for (const piece of pieces) {
    const sentence = short + piece;
    if (sentence.trim().length < MIN_SENTENCE_LENGTH) {
      short = sentence;
    } else {
      sentences.push(sentence);
      short = '';
    }
  }
  return short ? [...sentences, short] : sentences;
}

const pauseAfter = (sentence: string) =>
  Math.min(MAX_PAUSE_MS, Math.max(MIN_PAUSE_MS, sentence.length * PAUSE_MS_PER_CHARACTER));

// The part of a new turn's narration to show: a sentence at a time, following the voice when it reads.
export function useTypedText(text: string, turnId?: number) {
  const enabled = !!turnId && typingEnabled() && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const sentences = useMemo(() => enabled ? splitSentences(text) : [], [enabled, text]);
  const [frame, setFrame] = useState({ turnId, text, count: 1 });
  useLayoutEffect(() => {
    if (sentences.length < 2) {
      return;
    }
    const motion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    let count = 1;
    let timer: number;
    const stop = () => {
      window.clearTimeout(timer);
      window.removeEventListener('narration-progress', sync);
      motion?.removeEventListener?.('change', finish);
    };
    const show = (next: number) => {
      window.clearTimeout(timer);
      count = Math.max(count, next);
      setFrame({ turnId, text, count });
      if (count >= sentences.length) {
        stop();
      } else {
        timer = window.setTimeout(() => show(count + 1), pauseAfter(sentences[count - 1]));
      }
    };
    function finish() {
      show(sentences.length);
    }
    function sync(event: Event) {
      const progress = (event as CustomEvent<Progress>).detail;
      if (progress.text !== text || !Number.isFinite(progress.fraction)) {
        return;
      }
      if (progress.fraction >= 1) {
        finish();
        return;
      }
      // Every sentence that starts at or before the voice. Each report restarts the pause,
      // so the reveal carries on by itself if playback stops or reports dry up.
      let start = 0;
      let reached = 0;
      while (reached < sentences.length && start <= progress.fraction * text.length) {
        start += sentences[reached].length;
        reached += 1;
      }
      show(reached);
    }
    window.addEventListener('narration-progress', sync);
    motion?.addEventListener?.('change', finish);
    show(1);
    return stop;
  }, [sentences, text, turnId]);
  if (!enabled) {
    return text;
  }
  return sentences.slice(0, frame.turnId === turnId && frame.text === text ? frame.count : 1).join('');
}
