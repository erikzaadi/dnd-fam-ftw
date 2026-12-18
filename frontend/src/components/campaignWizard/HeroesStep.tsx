import { useState } from 'react';
import { AI_HERO_ROLES, GENERATED_PARTY_MAX, GENERATED_PARTY_MIN, isAiHero } from '@dnd-fam-ftw/shared';
import type { AiHeroRole, GeneratedHero, GeneratedPartyResponse } from '@dnd-fam-ftw/shared';
import { wizardAiRole, type WizardHeroes } from '../../campaignWizard/wizardAnswers';
import { apiFetch } from '../../lib/api';
import { AI_ROLE_LABELS } from '../../lib/heroPlayer';
import { AiHeroBadge } from '../HeroPlayerPicker';
import { StepButton } from '../wizard/WizardParts';
import { FieldLabel } from './BasicsFields';

// The Apprentice flow's Heroes step: make the heroes on Assemble Heroes as before, or
// roll a balanced party now from Quick Start's hero lists (no AI call). The family can add
// one AI hero (#376) on top. The previewed party is the one the adventure starts with.

const SIZES = Array.from({ length: GENERATED_PARTY_MAX - GENERATED_PARTY_MIN + 1 }, (_, index) => GENERATED_PARTY_MIN + index);

const HeroCard = ({ hero }: { hero: GeneratedHero }) => (
  <li className={`rounded-2xl border-2 bg-slate-900/70 px-4 py-3 ${isAiHero(hero) ? 'border-sky-900/70' : 'border-slate-800'}`}>
    <p className="flex items-center gap-2 text-sm font-black text-white">
      {hero.name}
      {isAiHero(hero) && <AiHeroBadge role={hero.aiRole} />}
    </p>
    <p className="text-xs font-semibold text-amber-300">{hero.species} {hero.class}{isAiHero(hero) && hero.aiRole ? ` · AI ${AI_ROLE_LABELS[hero.aiRole].label.toLowerCase()}` : ''}</p>
    <p className="mt-1 text-xs italic text-slate-400">{hero.quirk}</p>
    <p className="mt-2 text-xs text-slate-300">Might {hero.stats.might} · Magic {hero.stats.magic} · Mischief {hero.stats.mischief}</p>
  </li>
);

export const HeroesStep = ({ value, onChange }: { value: WizardHeroes; onChange: (patch: Partial<WizardHeroes>) => void }) => {
  const [rolling, setRolling] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const aiRole = wizardAiRole(value);
  const familyHeroes = value.party.filter(hero => !isAiHero(hero));

  const fetchParty = async (size: number, role: AiHeroRole | null): Promise<GeneratedHero[] | null> => {
    setRolling(true);
    setError(null);
    try {
      const res = await apiFetch(`/characters/generated-party?size=${size}${role ? `&aiRole=${role}` : ''}`);
      const data = await res.json().catch(() => ({})) as Partial<GeneratedPartyResponse>;
      if (!res.ok || !Array.isArray(data.heroes)) {
        setError('The heroes could not be rolled right now.');
        return null;
      }
      return data.heroes;
    } catch {
      setError('The heroes could not be rolled right now.');
      return null;
    } finally {
      setRolling(false);
    }
  };

  // Rolls a whole new party, keeping the AI hero's role if one was chosen.
  const roll = async (size: number) => {
    const heroes = await fetchParty(size, aiRole);
    if (heroes) {
      onChange({ size, party: heroes });
    }
  };

  // Adds, swaps or removes the AI hero and keeps the family's rolled heroes as they are.
  const chooseAiRole = async (role: AiHeroRole | null) => {
    if (!role) {
      onChange({ party: familyHeroes });
      return;
    }
    const heroes = await fetchParty(value.size, role);
    const aiHero = heroes?.find(hero => isAiHero(hero));
    if (heroes && aiHero) {
      onChange(familyHeroes.length === value.size ? { party: [...familyHeroes, aiHero] } : { party: heroes });
    }
  };

  const chooseGenerate = () => {
    onChange({ generate: true });
    if (familyHeroes.length !== value.size) {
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

          <div className="space-y-3">
            <FieldLabel label="Add an AI hero?" hint="The AI plays one more hero for you. Its turns use the same daily budget as yours." />
            <div className="flex flex-wrap gap-2">
              {([null, ...AI_HERO_ROLES] as (AiHeroRole | null)[]).map(role => (
                <button
                  key={role ?? 'none'}
                  type="button"
                  aria-pressed={aiRole === role}
                  disabled={rolling}
                  onClick={() => void chooseAiRole(role)}
                  className={`rounded-xl border-2 px-3 py-2 text-xs font-black uppercase tracking-widest transition-colors disabled:opacity-60 ${aiRole === role ? 'border-sky-400 bg-sky-500/15 text-white' : 'border-slate-700 bg-slate-900/70 text-slate-400 hover:border-slate-500'}`}
                >
                  {role ? `Add an AI ${AI_ROLE_LABELS[role].label.toLowerCase()}` : 'No AI hero'}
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
            {rolling ? 'Rolling...' : familyHeroes.length > 0 ? 'Roll new heroes' : 'Roll heroes'}
          </button>
        </div>
      )}
    </div>
  );
};
