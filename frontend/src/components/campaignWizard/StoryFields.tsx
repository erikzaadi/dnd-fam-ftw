import { FieldLabel } from './BasicsFields';
import { PLACES_EXAMPLE, PLACES_HINT, STORY_STEPS } from '../../campaignWizard/storySteps';
import type { StoryFieldSpec } from '../../campaignWizard/storySteps';
import type { StoryStepId, WizardStory } from '../../campaignWizard/wizardAnswers';
import { TEXT_LIMITS, type CampaignPlace } from '@dnd-fam-ftw/shared';
import { imgSrc } from '../../lib/api';
import { EncounterBuilder } from './EncounterStep';

// One Advanced story step: its boxes, each with a hint and an example. Every step is optional.

const LEVELS = [2, 3, 4, 5, 6, 7, 8, 9, 10];

const Example = ({ text }: { text: string }) => (
  <p className="text-xs italic leading-snug text-slate-500">Example: {text}</p>
);

const inputClass = 'w-full rounded-xl border-2 border-slate-800 bg-black/40 px-3 py-2 text-sm outline-none focus:border-amber-500/50';

const StoryTextField = ({ spec, value, onChange }: { spec: StoryFieldSpec; value: string; onChange: (value: string) => void }) => (
  <div className="space-y-2">
    <FieldLabel label={spec.label} hint={spec.hint} />
    <textarea
      aria-label={spec.label}
      value={value}
      onChange={event => onChange(event.target.value)}
      maxLength={TEXT_LIMITS.campaignAnswer}
      className="h-28 w-full resize-none rounded-[20px] border-2 border-slate-800 bg-black/40 p-4 text-sm outline-none focus:border-amber-500/50"
    />
    <Example text={spec.example} />
  </div>
);

const PlacesField = ({ places, onChange }: { places: CampaignPlace[]; onChange: (places: CampaignPlace[]) => void }) => {
  const change = (index: number, patch: Partial<CampaignPlace>) =>
    onChange(places.map((place, i) => (i === index ? { ...place, ...patch } : place)));
  return (
    <div className="space-y-3">
      <FieldLabel label="Places" hint={PLACES_HINT} />
      {places.map((place, index) => (
        <div key={index} className="space-y-2 rounded-2xl border border-slate-800 bg-slate-900/60 p-3">
          <div className="flex gap-2">
            <input
              aria-label={`Place ${index + 1} name`}
              placeholder="Name"
              value={place.name}
              onChange={event => change(index, { name: event.target.value })}
              className={`${inputClass} min-w-0 flex-1`}
            />
            <select
              aria-label={`Place ${index + 1} level`}
              value={place.minLevel ?? ''}
              onChange={event => change(index, { minLevel: event.target.value ? Number(event.target.value) : null })}
              className="rounded-xl border-2 border-slate-800 bg-black/40 px-2 py-2 text-sm text-slate-200 outline-none focus:border-amber-500/50"
            >
              <option value="">Open from the start</option>
              {LEVELS.map(level => <option key={level} value={level}>From level {level}</option>)}
            </select>
          </div>
          <div className="flex gap-2">
            <input
              aria-label={`Place ${index + 1} description`}
              placeholder="What is it like? (optional)"
              value={place.description ?? ''}
              onChange={event => change(index, { description: event.target.value })}
              className={`${inputClass} min-w-0 flex-1`}
            />
            <button
              type="button"
              onClick={() => onChange(places.filter((_, i) => i !== index))}
              aria-label={`Remove place ${index + 1}`}
              className="rounded-xl px-3 text-sm font-black text-slate-500 hover:bg-slate-800 hover:text-slate-200"
            >
              ✕
            </button>
          </div>
        </div>
      ))}
      <button
        type="button"
        onClick={() => onChange([...places, { name: '', description: '', minLevel: null }])}
        className="rounded-xl border-2 border-dashed border-slate-700 px-4 py-2 text-xs font-black uppercase tracking-widest text-slate-400 hover:border-slate-500 hover:text-slate-200"
      >
        Add a place
      </button>
      <Example text={PLACES_EXAMPLE} />
    </div>
  );
};

export const StoryStepIcon = ({ step }: { step: StoryStepId }) => (
  <img src={imgSrc(STORY_STEPS[step].icon)} alt="" className="h-10 w-10 rounded-xl object-cover" />
);

export const StoryStepFields = ({
  step,
  story,
  onChange,
}: {
  step: StoryStepId;
  story: WizardStory;
  onChange: (patch: Partial<WizardStory>) => void;
}) => (
  <div className="space-y-5">
    <p className="text-sm text-slate-400">Optional. Skip every story step and the AI Dungeon Master writes the whole plan.</p>
    {step === 'encounters' && <EncounterBuilder drafts={story.encounterDrafts} onChange={encounterDrafts => onChange({ encounterDrafts })} />}
    {step === 'places'
      ? <PlacesField places={story.places} onChange={places => onChange({ places })} />
      : STORY_STEPS[step].fields.map(spec => (
        <StoryTextField key={spec.field} spec={spec} value={story[spec.field]} onChange={value => onChange({ [spec.field]: value })} />
      ))}
  </div>
);
