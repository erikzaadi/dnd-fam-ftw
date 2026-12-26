import { useEffect, useState } from 'react';
import { TEXT_LIMITS } from '@dnd-fam-ftw/shared';
import type { Character } from '../../types';
import { imgSrc } from '../../lib/api';
import { AiHeroBadge } from '../HeroPlayerPicker';
import { isShortcutKey, shortcutKey } from '../../lib/keyboard';

export const AI_HERO_ACT_KEY = 'y';
export const AI_HERO_TAKE_OVER_KEY = 't';

interface AiHeroTurnPanelProps {
  hero: Character;
  // Seconds before the hero acts by itself; null when it waits for a tap (every family hero is down).
  secondsLeft: number | null;
  // The scene is still typing out or being read aloud, so the count has not started.
  waitingForScene?: boolean;
  // The turn is being sent or played: buttons are disabled.
  disabled: boolean;
  error: string | null;
  // Keyboard keys for the two buttons; off on a second copy of the panel (the mobile overlay).
  shortcuts?: boolean;
  // A small strip over the bottom of the story: the phone, with the actions closed (#518).
  compact?: boolean;
  // What the family suggests; the hero still chooses. Empty: no hint.
  hint: string;
  onHintChange: (hint: string) => void;
  // Must be stable: also called with false when a focused field goes away.
  onHintFocusChange: (focused: boolean) => void;
  onActNow: () => void;
  // Shows the normal action dock for this one turn.
  onTakeOver: () => void;
}

const HintField = ({ heroName, hint, disabled, autoFocus, onHintChange, onHintFocusChange, onSubmit }: {
  heroName: string;
  autoFocus: boolean;
  onSubmit: () => void;
} & Pick<AiHeroTurnPanelProps, 'hint' | 'disabled' | 'onHintChange' | 'onHintFocusChange'>) => {
  // React sends no blur when a focused field is removed.
  useEffect(() => () => onHintFocusChange(false), [onHintFocusChange]);
  return (
    <form
      onSubmit={e => {
        e.preventDefault();
        if (hint.trim() && !disabled) {
          onSubmit();
        }
      }}
    >
      <label className="flex flex-col gap-1 text-sm font-semibold text-slate-300">
        Give a hint
        <input
          type="text"
          value={hint}
          maxLength={TEXT_LIMITS.aiHeroHint}
          disabled={disabled}
          autoFocus={autoFocus}
          placeholder="Maybe keep the goblin busy"
          aria-description={`${heroName} still chooses what to do`}
          onChange={e => onHintChange(e.target.value)}
          onFocus={() => onHintFocusChange(true)}
          onBlur={() => onHintFocusChange(false)}
          className="w-full rounded-xl border border-slate-600 bg-slate-950 px-3 py-2 text-base font-normal text-white placeholder:text-slate-500 focus:border-sky-400 focus:outline-none disabled:opacity-50"
        />
      </label>
    </form>
  );
};

// Takes the action dock's place while an AI hero is up (#381): the family can let it act
// now, or play this one turn themselves.
export const AiHeroTurnPanel = ({ hero, secondsLeft, waitingForScene = false, disabled, error, shortcuts = true, compact = false, hint, onHintChange, onHintFocusChange, onActNow, onTakeOver }: AiHeroTurnPanelProps) => {
  const waitsForTap = secondsLeft === null;
  const [hintOpen, setHintOpen] = useState(false);
  const buttonText = compact ? 'text-xs tracking-wide' : 'text-sm tracking-widest';
  const portraitSize = compact ? 'h-12 w-12 rounded-xl' : 'h-20 w-20 rounded-2xl';

  useEffect(() => {
    if (!shortcuts) {
      return;
    }
    const handler = (e: KeyboardEvent) => {
      if (disabled || !isShortcutKey(e) || e.defaultPrevented) {
        return;
      }
      const key = shortcutKey(e);
      if (key === AI_HERO_ACT_KEY) {
        e.preventDefault();
        onActNow();
      } else if (key === AI_HERO_TAKE_OVER_KEY && !waitsForTap) {
        e.preventDefault();
        onTakeOver();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [disabled, onActNow, onTakeOver, shortcuts, waitsForTap]);

  return (
    <div
      className={`flex flex-col ${compact
        ? 'gap-2 rounded-2xl border border-sky-700/50 bg-slate-950/92 p-2 shadow-2xl backdrop-blur-md'
        : 'h-full gap-4 overflow-y-auto rounded-[32px] border border-slate-800 bg-slate-900 p-4 scrollbar-hide'}`}
      data-testid={compact ? 'ai-hero-turn-strip' : 'ai-hero-turn-panel'}
    >
      {error && (
        <div className="rounded-xl border border-rose-700 bg-rose-950/60 px-4 py-2 text-xs font-semibold text-rose-300">
          {error}
        </div>
      )}
      {/* The strip's bottom row, with room on the right for the phone's sound button. */}
      <div className={`flex items-center gap-3 ${compact ? 'order-last pr-14 sm:pr-0' : 'rounded-2xl border border-sky-700/50 bg-sky-950/30 p-3'}`}>
        {hero.avatarUrl ? (
          <img src={imgSrc(hero.avatarUrl)} className={`${portraitSize} shrink-0 border-2 border-sky-400 object-cover`} alt={hero.name} />
        ) : (
          <div className={`${portraitSize} shrink-0 border-2 border-sky-400 bg-slate-700`} />
        )}
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex items-center gap-2">
            <span className="truncate text-base font-black">{hero.name}</span>
            <AiHeroBadge role={hero.aiRole} />
          </div>
          <p className="text-sm text-slate-300" aria-live="polite">
            {waitsForTap
              ? `Every family hero is down. ${hero.name} waits for you.`
              : waitingForScene
                ? `${hero.name} acts once you've read this`
                : compact
                  ? `${hero.name} acts in ${secondsLeft}s`
                  : `${hero.name} is up, acting in ${secondsLeft}`}
          </p>
        </div>
      </div>
      {(!compact || hintOpen || hint) && (
        <HintField
          heroName={hero.name}
          hint={hint}
          disabled={disabled}
          autoFocus={compact && hintOpen}
          onHintChange={onHintChange}
          onHintFocusChange={onHintFocusChange}
          onSubmit={onActNow}
        />
      )}
      <div className={compact ? 'grid grid-flow-col gap-2' : 'flex flex-col gap-2'}>
        <button
          type="button"
          onClick={onActNow}
          disabled={disabled}
          className={`rounded-2xl bg-sky-500 px-2 py-3 ${buttonText} font-black uppercase text-slate-950 hover:bg-sky-400 disabled:opacity-50`}
        >
          {hint.trim() ? 'Act with this hint' : waitsForTap ? `Let ${hero.name} act` : 'Act now'}
          {!compact && <span className="ml-2 text-xs opacity-60">[{AI_HERO_ACT_KEY}]</span>}
        </button>
        {compact && !hintOpen && !hint && (
          <button
            type="button"
            onClick={() => setHintOpen(true)}
            disabled={disabled}
            className={`rounded-2xl border border-slate-600 bg-slate-800 px-2 py-3 ${buttonText} font-black uppercase text-slate-200 hover:border-slate-400 disabled:opacity-50`}
          >
            Hint
          </button>
        )}
        {!waitsForTap && (
          <button
            type="button"
            onClick={onTakeOver}
            disabled={disabled}
            className={`rounded-2xl border border-slate-600 bg-slate-800 px-2 py-3 ${buttonText} font-black uppercase text-slate-200 hover:border-slate-400 disabled:opacity-50`}
          >
            I'll play {hero.name} this turn
            {!compact && <span className="ml-2 text-xs opacity-60">[{AI_HERO_TAKE_OVER_KEY}]</span>}
          </button>
        )}
      </div>
    </div>
  );
};
