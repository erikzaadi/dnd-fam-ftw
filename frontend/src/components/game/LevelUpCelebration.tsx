import { useEffect } from 'react';
import { MAX_LEVEL_TITLE } from '@dnd-fam-ftw/shared';
import { imgSrc } from '../../lib/api';
import type { LevelUp } from '../../lib/levelUps';
import { useOverlayLayer } from '../../hooks/useOverlayLayer';
import { ShareHeroPanel } from '../ShareHeroPanel';

type LevelUpCelebrationProps = {
  levelUp: LevelUp | null;
  // Level-ups still waiting after this one; they show one after another.
  remaining?: number;
  onDismiss: () => void;
  // Moves on by itself after this long; 0 waits for a tap.
  autoDismissMs?: number;
  // The adventure's id: at the highest level the card offers to share the hero (#243).
  sessionId?: string;
};

const SPARKS = ['left-[8%] top-[12%]', 'right-[10%] top-[18%]', 'left-[18%] bottom-[14%]', 'right-[16%] bottom-[10%]', 'left-1/2 top-[6%]'];

// A short on-screen celebration for one hero's level-up. Anyone at the table can tap
// it away; level 10 gets a bigger card that names the title.
export const LevelUpCelebration = ({ levelUp, remaining = 0, onDismiss, autoDismissMs = 6000, sessionId }: LevelUpCelebrationProps) => {
  // The level 10 card can share the hero, so it waits for a tap instead of moving on by itself.
  const offerShare = !!levelUp?.maxLevel && !!sessionId;

  useEffect(() => {
    if (!levelUp || autoDismissMs <= 0 || offerShare) {
      return;
    }
    const timer = setTimeout(onDismiss, autoDismissMs);
    return () => clearTimeout(timer);
  }, [levelUp, autoDismissMs, onDismiss, offerShare]);

  // Esc or Enter taps it away. Enter is marked handled so it doesn't also press a button behind it.
  // With the share switch on the card, Enter is left to the switch and its buttons.
  useOverlayLayer(onDismiss, {
    active: levelUp !== null,
    onKey: event => {
      if (event.key === 'Enter' && !offerShare) {
        event.preventDefault();
        onDismiss();
      }
    },
  });

  if (!levelUp) {
    return null;
  }

  const big = levelUp.maxLevel;
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`${levelUp.name} leveled up`}
      data-testid="level-up-celebration"
      onClick={onDismiss}
      className="fixed inset-0 z-[180] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm cursor-pointer animate-in fade-in duration-300"
    >
      <div
        key={`${levelUp.heroId}-${levelUp.level}`}
        className={`relative w-full overflow-hidden rounded-[32px] border-2 bg-slate-900 text-center shadow-2xl animate-in zoom-in-90 duration-500 ${big ? 'max-w-lg border-amber-300 p-8 md:p-10' : 'max-w-sm border-amber-500/60 p-6'}`}
      >
        {SPARKS.slice(0, big ? SPARKS.length : 3).map(position => (
          <span key={position} aria-hidden="true" className={`absolute ${position} text-amber-300 animate-ping ${big ? 'text-2xl' : 'text-lg'}`}>✦</span>
        ))}
        {levelUp.avatarUrl && (
          <img
            src={imgSrc(levelUp.avatarUrl)}
            alt=""
            className={`mx-auto mb-4 rounded-2xl object-cover ring-4 ring-amber-400/70 ${big ? 'h-28 w-28' : 'h-20 w-20'}`}
          />
        )}
        <div className="text-xs font-black uppercase tracking-widest text-amber-400">Level up!</div>
        {big ? (
          <>
            <div className="mt-2 text-3xl md:text-4xl font-black text-white leading-tight">{levelUp.name} is now {MAX_LEVEL_TITLE}!</div>
            <div className="mt-2 text-lg font-black text-amber-300">Level {levelUp.level}, the highest there is</div>
          </>
        ) : (
          <div className="mt-2 text-2xl font-black text-white leading-tight">{levelUp.name} reached level {levelUp.level}!</div>
        )}
        {offerShare && sessionId && (
          <ShareHeroPanel sessionId={sessionId} heroId={levelUp.heroId} heroName={levelUp.name} className="mx-auto mt-6" />
        )}
        <button
          type="button"
          onClick={event => {
            event.stopPropagation();
            onDismiss();
          }}
          className="mt-6 rounded-full bg-amber-500 px-6 py-2 text-sm font-black uppercase tracking-widest text-slate-950 hover:bg-amber-400"
        >
          {remaining > 0 ? 'Next' : 'Hooray!'}
        </button>
      </div>
    </div>
  );
};
