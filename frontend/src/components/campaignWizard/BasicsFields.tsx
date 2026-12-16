import { TEXT_LIMITS } from '@dnd-fam-ftw/shared';
import { Tooltip } from '../Tooltip';
import { StepButton } from '../wizard/WizardParts';
import { DIFFICULTY_OPTIONS, LENGTH_OPTIONS, PACING_OPTIONS } from '../../campaignWizard/wizardOptions';
import type { AdventureFormat, Difficulty, GameMode } from '../../types';

// The basic choices of a new adventure. The Apprentice flow shows one per screen, the
// Advanced Basics step shows the first three together.

export const FieldLabel = ({ label, hint }: { label: string; hint: string }) => (
  <div className="flex items-center gap-2">
    <span className="text-xs font-black uppercase tracking-[0.2em] text-slate-400">{label}</span>
    <Tooltip content={hint} variant="description" position="bottom" align="left" portal wrapperClassName="inline-flex">
      <span aria-label={`About ${label}`} className="flex h-5 w-5 items-center justify-center rounded-full border border-slate-700 text-[10px] font-black text-slate-500">?</span>
    </Tooltip>
  </div>
);

export const IdeaField = ({ value, onChange }: { value: string; onChange: (value: string) => void }) => (
  <div className="space-y-3">
    <FieldLabel label="The idea" hint="Optional. Leave it empty and the AI Dungeon Master picks a world for you." />
    <textarea
      aria-label="Adventure idea"
      placeholder="Example: a moonlit candy forest where lost toys guard an ancient gate..."
      value={value}
      onChange={event => onChange(event.target.value)}
      maxLength={TEXT_LIMITS.worldDescription}
      className="h-32 w-full resize-none rounded-[24px] border-2 border-slate-800 bg-black/40 p-4 text-base outline-none focus:border-amber-500/50"
    />
  </div>
);

export const DifficultyField = ({ value, onChange }: { value: Difficulty; onChange: (value: Difficulty) => void }) => (
  <div className="space-y-3">
    <FieldLabel label="Difficulty" hint="Difficulty sets the number heroes need to beat and how much failed rolls hurt." />
    <div className="grid gap-3 sm:grid-cols-3">
      {DIFFICULTY_OPTIONS.map(option => (
        <StepButton key={option.id} active={value === option.id} title={option.label} description={option.description} onClick={() => onChange(option.id)} />
      ))}
    </div>
  </div>
);

export const PacingField = ({ value, preferred, onChange }: { value: GameMode; preferred: GameMode; onChange: (value: GameMode) => void }) => (
  <div className="space-y-3">
    <FieldLabel label="Pacing" hint="Pacing changes how quickly danger appears. Cinematic breathes, fast escalates, and ZUG-MA-GEDDON starts in chaos." />
    <div className="grid gap-3 sm:grid-cols-2">
      {PACING_OPTIONS.map(option => (
        <StepButton
          key={option.id}
          active={value === option.id}
          title={option.label}
          description={option.id === preferred ? `${option.description} Your setup pick.` : option.description}
          onClick={() => onChange(option.id)}
        />
      ))}
    </div>
  </div>
);

export const LengthField = ({ value, onChange }: { value: AdventureFormat; onChange: (value: AdventureFormat) => void }) => (
  <div className="space-y-3">
    <FieldLabel label="Length" hint="You can still wrap up a long-lived world's chapter whenever you like, or keep a one-evening world going as a new chapter." />
    <div className="grid gap-3 sm:grid-cols-2">
      {LENGTH_OPTIONS.map(option => (
        <StepButton key={option.id} active={value === option.id} title={option.label} description={option.description} onClick={() => onChange(option.id)} />
      ))}
    </div>
  </div>
);
