import { useEffect, useRef, useState } from 'react';

export const AI_HERO_COUNTDOWN_SECONDS = 10;

interface AiHeroCountdownOptions {
  // The countdown runs only while this is true (an AI hero is up and nobody took over).
  enabled: boolean;
  // Holds the count where it is (a dialog, the Chronicle or a celebration is open).
  paused: boolean;
  // A new key starts the count over: one key per turn.
  resetKey: string;
  seconds?: number;
  // Called when the count reaches zero on a visible tab, once per key. Resolving to a
  // number (the server says the table is still reading) counts that many seconds more and
  // calls again, under the same holds: a take-over or a new turn ends it.
  onExpire: () => Promise<number | undefined>;
}

const tabHidden = (): boolean => typeof document !== 'undefined' && document.visibilityState === 'hidden';

// Seconds left before an AI hero acts (#381), or null when no countdown runs. The count
// never moves on a hidden tab, so nothing plays while nobody is looking. Shared by the
// website, car mode and terminal mode.
export const useAiHeroCountdown = ({
  enabled,
  paused,
  resetKey,
  seconds = AI_HERO_COUNTDOWN_SECONDS,
  onExpire,
}: AiHeroCountdownOptions): number | null => {
  const [count, setCount] = useState({ key: resetKey, left: seconds });
  const [hidden, setHidden] = useState(tabHidden);
  const onExpireRef = useRef(onExpire);
  const firedKeyRef = useRef<string | null>(null);

  // A new turn starts the count over (React's pattern for state that follows props).
  if (count.key !== resetKey) {
    setCount({ key: resetKey, left: seconds });
  }
  const left = count.key === resetKey ? count.left : seconds;

  useEffect(() => {
    onExpireRef.current = onExpire;
  });

  useEffect(() => {
    const update = () => setHidden(tabHidden());
    document.addEventListener('visibilitychange', update);
    return () => document.removeEventListener('visibilitychange', update);
  }, []);

  const live = enabled && !paused && !hidden;

  useEffect(() => {
    if (!live || left <= 0) {
      return;
    }
    const timer = setTimeout(() => {
      setCount(prev => (prev.key === resetKey ? { key: prev.key, left: prev.left - 1 } : prev));
    }, 1000);
    return () => clearTimeout(timer);
  }, [live, left, resetKey]);

  useEffect(() => {
    if (live && left <= 0 && firedKeyRef.current !== resetKey) {
      firedKeyRef.current = resetKey;
      void onExpireRef.current().then(retryAfterSeconds => {
        if (retryAfterSeconds && firedKeyRef.current === resetKey) {
          firedKeyRef.current = null;
          setCount(prev => (prev.key === resetKey ? { key: prev.key, left: retryAfterSeconds } : prev));
        }
      });
    }
  }, [live, left, resetKey]);

  return enabled ? Math.max(0, left) : null;
};
