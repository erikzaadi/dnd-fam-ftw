import { useState } from 'react';
import type { HeroTraitOffer } from '../types';
import { TraitWhenLine } from './TraitWhenLine';

export const SupportTraitBadge = () => (
  <span className="px-2 py-0.5 rounded-full border border-emerald-500/30 bg-emerald-950/60 text-[10px] font-black uppercase tracking-widest text-emerald-200">Helps the party</span>
);

interface TraitOfferPickerProps {
  offer: HeroTraitOffer;
  heroName: string;
  subtitle?: string;
  // Resolves to an error message or null.
  onPick: (traitName: string) => Promise<string | null>;
  className?: string;
}

// A hero's pending trait offer, in the hero popup and on the level-up card.
export const TraitOfferPicker = ({ offer, heroName, subtitle, onPick, className = '' }: TraitOfferPickerProps) => {
  const [picking, setPicking] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const pick = async (traitName: string) => {
    if (picking) {
      return;
    }
    setPicking(traitName);
    setError(null);
    const refused = await onPick(traitName);
    setPicking(null);
    setError(refused);
  };

  return (
    <div className={`p-4 rounded-3xl border-2 border-amber-500/40 bg-amber-950/20 text-left ${className}`} data-testid="trait-offer">
      <h4 className={`text-xs font-black uppercase tracking-widest text-amber-400 ${subtitle ? 'mb-1' : 'mb-3'}`}>
        {offer.options.length === 1 ? 'A signature trait is ready' : 'Choose a new trait'}
      </h4>
      {subtitle && <p className="text-xs text-slate-400 mb-3">{subtitle}</p>}
      <ul className="space-y-2">
        {offer.options.map(option => (
          <li key={option.name} className="flex items-start gap-3 p-3 rounded-2xl border border-slate-800 bg-slate-950/60">
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-sm font-black text-amber-300">{option.name}</span>
                {option.support && <SupportTraitBadge />}
              </div>
              <p className="text-xs text-slate-400 mt-1">{option.description}</p>
              <TraitWhenLine trait={option} heroName={heroName} />
            </div>
            <button
              type="button"
              onClick={() => void pick(option.name)}
              disabled={picking !== null}
              aria-label={`Pick ${option.name}`}
              className="shrink-0 px-3 py-2 rounded-xl border border-amber-500/50 bg-amber-500/20 text-amber-200 text-xs font-black uppercase tracking-widest hover:bg-amber-500/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {picking === option.name ? 'Picking...' : 'Pick'}
            </button>
          </li>
        ))}
      </ul>
      {error && <p role="alert" className="text-xs text-rose-300 mt-3">{error}</p>}
    </div>
  );
};
