import { useEffect, useState } from 'react';
import { MAX_LEVEL_TITLE, SIGNATURE_TRAIT_LEVEL, nextTraitOfferLevel } from '@dnd-fam-ftw/shared';
import type { Character, HeroTrait } from '../../types';
import { imgSrc } from '../../lib/api';
import type { LevelUp } from '../../lib/levelUps';
import { useOverlayLayer } from '../../hooks/useOverlayLayer';
import { ShareHeroPanel } from '../ShareHeroPanel';
import { SupportTraitBadge, TraitOfferPicker } from '../TraitOfferPicker';
import { TraitWhenLine } from '../TraitWhenLine';

type LevelUpCelebrationProps = {
  levelUp: LevelUp | null;
  // Level-ups still waiting after this one; they show one after another.
  remaining?: number;
  onDismiss: () => void;
  // Moves on by itself after this long; 0 waits for a tap.
  autoDismissMs?: number;
  // The adventure's id: at the highest level the card offers to share the hero (#243).
  sessionId?: string;
  // The hero in the current party: a trait offer is often written after the level rose.
  hero?: Character;
  // Picks a trait from the hero's pending offer; resolves to an error message or null.
  onPickTrait?: (characterId: string, traitName: string) => Promise<string | null>;
};

// How long a picked trait stays on the card before it moves on.
const PICKED_TRAIT_MS = 2500;

const SPARKS = ['left-[8%] top-[12%]', 'right-[10%] top-[18%]', 'left-[18%] bottom-[14%]', 'right-[16%] bottom-[10%]', 'left-1/2 top-[6%]'];

const EarnedTrait = ({ title, trait, heroName }: { title: string; trait: HeroTrait; heroName: string }) => (
  <div role="status" className="mt-6 rounded-3xl border-2 border-amber-500/40 bg-amber-950/20 p-4">
    <div className="flex flex-wrap items-center justify-center gap-2">
      <span className="text-lg font-black text-amber-300">{title}</span>
      {trait.support && <SupportTraitBadge />}
    </div>
    <p className="mt-1 text-sm text-slate-300">{trait.description}</p>
    <TraitWhenLine trait={trait} heroName={heroName} />
  </div>
);

// A short on-screen celebration for one hero's level-up. Anyone at the table can tap
// it away; level 10 gets a bigger card that names the title. A hero with a new trait to
// pick can pick it right here, or later in the hero popup.
export const LevelUpCelebration = ({ levelUp, remaining = 0, onDismiss, autoDismissMs = 6000, sessionId, hero, onPickTrait }: LevelUpCelebrationProps) => {
  // Tied to its level-up, so a pick never shows on the next hero's card.
  const [picked, setPicked] = useState<{ levelUp: LevelUp; trait: HeroTrait } | null>(null);
  const pickedTrait = picked && picked.levelUp === levelUp ? picked.trait : undefined;
  const offer = !pickedTrait && onPickTrait ? hero?.traitOffer : undefined;
  const missingTraitLevel = hero && onPickTrait && !pickedTrait ? nextTraitOfferLevel(hero) : null;
  const signatureTrait = levelUp?.maxLevel ? hero?.traits?.find(trait => trait.level === SIGNATURE_TRAIT_LEVEL) : undefined;
  // The signature trait is granted, so waiting for it leaves nothing to pick.
  const canPickLater = !!offer || (missingTraitLevel !== null && missingTraitLevel < SIGNATURE_TRAIT_LEVEL);
  // The level 10 card can share the hero, so it waits for a tap instead of moving on by itself.
  const offerShare = !!levelUp?.maxLevel && !!sessionId;
  const waitsForTap = offerShare || !!offer || missingTraitLevel !== null;
  const dismissMs = pickedTrait ? PICKED_TRAIT_MS : autoDismissMs;

  useEffect(() => {
    if (!levelUp || autoDismissMs <= 0 || waitsForTap) {
      return;
    }
    const timer = setTimeout(onDismiss, dismissMs);
    return () => clearTimeout(timer);
  }, [levelUp, autoDismissMs, dismissMs, onDismiss, waitsForTap]);

  // Esc or Enter taps it away. Enter is marked handled so it doesn't also press a button behind it.
  // With the share switch or a trait offer on the card, Enter is left to the buttons there.
  useOverlayLayer(onDismiss, {
    active: levelUp !== null,
    onKey: event => {
      if (event.key === 'Enter' && !offerShare && !offer) {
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
        data-testid="level-up-card"
        className={`relative w-full max-h-full overflow-x-hidden overflow-y-auto rounded-[32px] border-2 bg-slate-900 text-center shadow-2xl animate-in zoom-in-90 duration-500 ${big ? 'max-w-lg md:max-w-2xl border-amber-300 p-8 md:p-10' : 'max-w-md md:max-w-xl border-amber-500/60 p-6'}`}
      >
        {SPARKS.slice(0, big ? SPARKS.length : 3).map(position => (
          <span key={position} aria-hidden="true" className={`absolute ${position} text-amber-300 animate-ping pointer-events-none ${big ? 'text-2xl' : 'text-lg'}`}>✦</span>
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
        {signatureTrait && <EarnedTrait title={`${levelUp.name} earned the signature trait ${signatureTrait.name}`} trait={signatureTrait} heroName={levelUp.name} />}
        {pickedTrait && <EarnedTrait title={`${levelUp.name} learned ${pickedTrait.name}!`} trait={pickedTrait} heroName={levelUp.name} />}
        {offer && onPickTrait && (
          // A tap that misses a Pick button must not close the card.
          <div className="mt-6 cursor-default" onClick={event => event.stopPropagation()}>
            <TraitOfferPicker
              offer={offer}
              heroName={levelUp.name}
              onPick={async traitName => {
                const error = await onPickTrait(levelUp.heroId, traitName);
                const trait = offer.options.find(option => option.name === traitName);
                if (!error && trait) {
                  setPicked({ levelUp, trait });
                }
                return error;
              }}
            />
          </div>
        )}
        {missingTraitLevel !== null && (
          <p role="status" className="mt-4 text-sm text-amber-200">A new trait is on its way...</p>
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
          {canPickLater ? 'Pick later' : remaining > 0 ? 'Next' : 'Hooray!'}
        </button>
      </div>
    </div>
  );
};
