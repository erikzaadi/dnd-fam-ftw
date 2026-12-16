import { useState } from 'react';
import { GENERATED_PARTY_MAX, GENERATED_PARTY_MIN } from '@dnd-fam-ftw/shared';
import type { GeneratedHero, GeneratedPartyResponse } from '@dnd-fam-ftw/shared';
import type { WizardHeroes } from '../../campaignWizard/wizardAnswers';
import { apiFetch } from '../../lib/api';
import { StepButton } from '../wizard/WizardParts';
import { FieldLabel } from './BasicsFields';

// The Apprentice flow's Heroes step: make the heroes on Assemble Heroes as before, or
// roll a balanced party now from Quick Start's hero lists (no AI). The previewed party is
// the one the adventure starts with.

const SIZES = Array.from({ length: GENERATED_PARTY_MAX - GENERATED_PARTY_MIN + 1 }, (_, index) => GENERATED_PARTY_MIN + index);

const HeroCard = ({ hero }: { hero: GeneratedHero }) => (
  <li className="rounded-2xl border-2 border-slate-800 bg-slate-900/70 px-4 py-3">
    <p className="text-sm font-black text-white">{hero.name}</p>
    <p className="text-xs font-semibold text-amber-300">{hero.species} {hero.class}</p>
    <p className="mt-1 text-xs italic text-slate-400">{hero.quirk}</p>
    <p className="mt-2 text-xs text-slate-300">Might {hero.stats.might} · Magic {hero.stats.magic} · Mischief {hero.stats.mischief}</p>
  </li>
);

export const HeroesStep = ({ value, onChange }: { value: WizardHeroes; onChange: (patch: Partial<WizardHeroes>) => void }) => {
  const [rolling, setRolling] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const roll = async (size: number) => {
    setRolling(true);
    setError(null);
    try {
      const res = await apiFetch(`/characters/generated-party?size=${size}`);
      const data = await res.json().catch(() => ({})) as Partial<GeneratedPartyResponse>;
      if (!res.ok || !Array.isArray(data.heroes)) {
        setError('The heroes could not be rolled right now.');
        return;
      }
      onChange({ size, party: data.heroes });
    } catch {
      setError('The heroes could not be rolled right now.');
    } finally {
      setRolling(false);
    }
  };

  const chooseGenerate = () => {
    onChange({ generate: true });
    if (value.party.length !== value.size) {
      void roll(value.size);
    }
  };

  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-2">
        <StepButton
          active={!value.generate}
          title="We'll make our own"
          description="Create each hero on Assemble Heroes after the adventure is created."
          onClick={() => onChange({ generate: false })}
        />
        <StepButton
          active={value.generate}
          title="Generate heroes for me"
          description="A ready, balanced party: a tank, a healer and a damage dealer first. The adventure starts with them, or you can edit them before starting."
          onClick={chooseGenerate}
        />
      </div>

      {value.generate && (
        <div className="space-y-4">
          <div className="space-y-3">
            <FieldLabel label="How many heroes?" hint="One hero for each player. You can add more on Assemble Heroes." />
            <div className="flex gap-2">
              {SIZES.map(size => (
                <button
                  key={size}
                  type="button"
                  aria-pressed={value.size === size}
                  disabled={rolling}
                  onClick={() => void roll(size)}
                  className={`h-11 w-11 rounded-xl border-2 text-sm font-black transition-colors disabled:opacity-60 ${value.size === size ? 'border-amber-500 bg-amber-600/15 text-white' : 'border-slate-700 bg-slate-900/70 text-slate-400 hover:border-slate-500'}`}
                >
                  {size}
                </button>
              ))}
            </div>
          </div>

          {value.party.length > 0 && (
            <ul aria-label="Generated heroes" className={`grid gap-3 sm:grid-cols-2 ${rolling ? 'opacity-60' : ''}`}>
              {value.party.map((hero, index) => <HeroCard key={`${hero.name}-${index}`} hero={hero} />)}
            </ul>
          )}

          {error && (
            <p className="rounded-2xl border border-rose-900/50 bg-rose-950/40 px-4 py-3 text-sm text-rose-300">{error}</p>
          )}

          <button
            type="button"
            disabled={rolling}
            onClick={() => void roll(value.size)}
            className="rounded-xl border-2 border-slate-700 px-4 py-2 text-xs font-black uppercase tracking-widest text-slate-200 transition-colors hover:border-amber-500/60 disabled:opacity-60"
          >
            {rolling ? 'Rolling...' : value.party.length > 0 ? 'Roll new heroes' : 'Roll heroes'}
          </button>
        </div>
      )}
    </div>
  );
};
