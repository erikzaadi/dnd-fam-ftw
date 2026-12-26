import { useCallback, useEffect, useState } from 'react';
import type { Character } from '../types';
import { detectLevelUps, partyLevels, type LevelUp, type PartyLevels } from '../lib/levelUps';
import { playLevelUpSfx } from '../session/sessionAudio';

type Seen = { sessionId: string; party: readonly Character[]; levels: PartyLevels };

// Level-ups the table hasn't seen yet, oldest first. The first party a session shows
// is only the baseline, so loading or reloading an adventure never replays a level-up:
// only a level that rises while the adventure is open is celebrated, once.
export const useLevelUpCelebrations = (
  sessionId: string | undefined,
  party: readonly Character[] | undefined,
  format: string | undefined,
) => {
  const [seen, setSeen] = useState<Seen | null>(null);
  const [queue, setQueue] = useState<LevelUp[]>([]);

  // Compared during render (React's pattern for state that follows props), so a
  // level-up shows in the same render as the party that brought it.
  if (sessionId && party && (seen?.party !== party || seen.sessionId !== sessionId)) {
    setSeen({ sessionId, party, levels: partyLevels(party) });
    if (seen && seen.sessionId !== sessionId) {
      // Another adventure: its level-ups are not this one's to show.
      setQueue([]);
    } else if (seen) {
      const levelUps = detectLevelUps(seen.levels, party, format);
      if (levelUps.length > 0) {
        setQueue([...queue, ...levelUps]);
      }
    }
  }

  // Once when a batch starts, not once per hero.
  const celebrating = queue.length > 0;
  useEffect(() => {
    if (celebrating) {
      playLevelUpSfx();
    }
  }, [celebrating]);

  const dismiss = useCallback(() => {
    setQueue(prev => prev.slice(1));
  }, []);

  return { current: queue[0] ?? null, remaining: Math.max(0, queue.length - 1), dismiss };
};
