import { useLayoutEffect, useState } from 'react';

const MS_PER_CHARACTER = 35;
const KEY = 'typeNarration';
export const typingEnabled = () => localStorage.getItem(KEY) !== 'false';
export const saveTyping = (enabled: boolean) => localStorage.setItem(KEY, String(enabled));

type Progress = { text: string; fraction: number };
export function reportSpeech(text: string, fraction: number) {
  window.dispatchEvent(new CustomEvent<Progress>('narration-progress', { detail: { text, fraction } }));
}

export function useTypedText(text: string, turnId?: number) {
  const enabled = !!turnId && typingEnabled() && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const [frame, setFrame] = useState({ turnId, visible: '' });
  useLayoutEffect(() => {
    const motion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!enabled || !text) {
      return;
    }
    const letters = Array.from(text);
    let count = 1;
    let timer: number;
    const stop = () => {
      window.clearTimeout(timer);
      window.removeEventListener('narration-progress', sync);
      motion?.removeEventListener?.('change', finish);
    };
    const show = (next: number) => {
      count = Math.max(count, next);
      setFrame({ turnId, visible: letters.slice(0, count).join('') });
      if (count >= letters.length) {
        stop();
      }
    };
    function finish() {
      show(letters.length);
    }
    function tick() {
      show(count + 1);
      if (count < letters.length) {
        timer = window.setTimeout(tick, MS_PER_CHARACTER);
      }
    }
    function sync(event: Event) {
      const progress = (event as CustomEvent<Progress>).detail;
      if (progress.text !== text || !Number.isFinite(progress.fraction)) {
        return;
      }
      window.clearTimeout(timer);
      show(Math.ceil(progress.fraction * letters.length));
      // Resume at the default speed if playback stops or boundaries dry up.
      if (count < letters.length) {
        timer = window.setTimeout(tick, 900);
      }
    }
    window.addEventListener('narration-progress', sync);
    motion?.addEventListener?.('change', finish);
    timer = window.setTimeout(tick, MS_PER_CHARACTER);
    return stop;
  }, [enabled, text, turnId]);
  if (!enabled) {
    return text;
  }
  return frame.turnId === turnId && frame.visible ? frame.visible : Array.from(text)[0] ?? '';
}
