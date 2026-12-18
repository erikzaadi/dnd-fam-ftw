import { AI_HERO_ROLES } from '@dnd-fam-ftw/shared';
import type { AiHeroRole } from '@dnd-fam-ftw/shared';
import { AI_ROLE_LABELS, type HeroPlayerValue } from '../lib/heroPlayer';

interface HeroPlayerPickerProps {
  value: HeroPlayerValue;
  onChange: (value: HeroPlayerValue) => void;
  disabled?: boolean;
  // Adds hidden playedBy/aiRole inputs so a surrounding form submits the choice.
  withFormInputs?: boolean;
}

const optionClass = (selected: boolean) =>
  `flex-1 rounded-xl border-2 px-3 py-2 text-xs font-black uppercase tracking-widest transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${selected ? 'border-amber-500 bg-amber-600/15 text-white' : 'border-slate-700 bg-slate-800/60 text-slate-400 hover:border-slate-500'}`;

export const HeroPlayerPicker = ({ value, onChange, disabled = false, withFormInputs = false }: HeroPlayerPickerProps) => (
  <fieldset className="space-y-2" disabled={disabled}>
    <legend className="mb-2 text-xs font-black uppercase tracking-widest text-amber-300">Who plays this hero?</legend>
    <div className="flex gap-2" role="radiogroup" aria-label="Who plays this hero?">
      <button
        type="button"
        role="radio"
        disabled={disabled}
        aria-checked={value.playedBy === 'family'}
        onClick={() => onChange({ ...value, playedBy: 'family' })}
        className={optionClass(value.playedBy === 'family')}
      >
        Our family
      </button>
      <button
        type="button"
        role="radio"
        disabled={disabled}
        aria-checked={value.playedBy === 'ai'}
        onClick={() => onChange({ ...value, playedBy: 'ai' })}
        className={optionClass(value.playedBy === 'ai')}
      >
        The AI
      </button>
    </div>
    {value.playedBy === 'ai' && (
      <div className="space-y-2">
        <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="AI hero role">
          {AI_HERO_ROLES.map(role => (
            <button
              key={role}
              type="button"
              role="radio"
              disabled={disabled}
              aria-checked={value.aiRole === role}
              onClick={() => onChange({ ...value, aiRole: role })}
              className={`rounded-xl border-2 px-2 py-2 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${value.aiRole === role ? 'border-sky-400 bg-sky-500/15 text-white' : 'border-slate-700 bg-slate-800/60 text-slate-400 hover:border-slate-500'}`}
            >
              <span className="block text-xs font-black uppercase tracking-widest text-sky-300">{AI_ROLE_LABELS[role].label}</span>
              <span className="mt-1 block text-[11px] leading-snug">{AI_ROLE_LABELS[role].description}</span>
            </button>
          ))}
        </div>
        <p className="text-xs text-slate-400">The AI plays this hero&apos;s turns. They use the same daily budget as yours.</p>
      </div>
    )}
    {withFormInputs && (
      <>
        <input type="hidden" name="playedBy" value={value.playedBy} />
        {value.playedBy === 'ai' && <input type="hidden" name="aiRole" value={value.aiRole} />}
      </>
    )}
  </fieldset>
);

interface AiHeroBadgeProps {
  role?: AiHeroRole;
  className?: string;
}

// Small "AI" chip shown beside an AI hero's portrait.
export const AiHeroBadge = ({ role, className = '' }: AiHeroBadgeProps) => (
  <span
    data-testid="ai-hero-badge"
    role="img"
    aria-label={`Played by the AI${role ? `, ${AI_ROLE_LABELS[role].label}` : ''}`}
    className={`inline-flex items-center rounded-full border border-sky-400/60 bg-sky-950/80 px-1.5 text-[9px] font-black uppercase leading-4 tracking-wider text-sky-200 ${className}`}
  >
    AI
  </span>
);
