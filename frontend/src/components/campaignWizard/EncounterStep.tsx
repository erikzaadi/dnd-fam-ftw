import { useState } from 'react';
import { ENCOUNTER_STAGES, ENEMY_ROLES, TRAIT_SCHOOLS } from '@dnd-fam-ftw/shared';
import { FieldLabel } from './BasicsFields';
import { MAX_ENCOUNTERS, emptyArea, emptyEncounter, emptyEnemy } from '../../campaignWizard/encounterDrafts';
import type { AreaDraft, EncounterDraft, EnemyDraft, EnemyRole, WeaknessDraft } from '../../campaignWizard/encounterDrafts';

// The encounter builder: up to four encounters with enemies and areas, written as the
// DM Prep's ENCOUNTER_SEEDS block (DM_PREP.md, Encounter seeds).

const ROLE_HINTS: Record<EnemyRole, string> = {
  minion: 'Minion: 1-3 HP, falls to one strong hit.',
  standard: 'Standard: 4-8 HP, an ordinary named foe.',
  elite: 'Elite: 9-14 HP, tougher than standard.',
  boss: 'Boss: 15-24 HP, a climax-level threat.',
  hazard: 'Hazard: 0-6 HP, the surroundings themselves, not fought directly.',
};

const STAGE_LABELS: Record<string, string> = { early: 'Early (levels 1-3)', mid: 'Middle (levels 4-6)', climax: 'Climax (levels 7-10)' };
const LEVELS = [2, 3, 4, 5, 6, 7, 8, 9, 10];

const inputClass = 'w-full min-w-0 rounded-xl border-2 border-slate-800 bg-black/40 px-3 py-2 text-sm outline-none focus:border-amber-500/50';
const selectClass = 'rounded-xl border-2 border-slate-800 bg-black/40 px-2 py-2 text-sm text-slate-200 outline-none focus:border-amber-500/50';
const smallButton = 'rounded-xl border-2 border-dashed border-slate-700 px-3 py-1.5 text-xs font-black uppercase tracking-widest text-slate-400 hover:border-slate-500 hover:text-slate-200';
const removeButton = 'rounded-xl px-2 text-sm font-black text-slate-500 hover:bg-slate-800 hover:text-slate-200';

const replaceAt = <T,>(items: T[], index: number, patch: Partial<T>): T[] =>
  items.map((item, i) => (i === index ? { ...item, ...patch } : item));
const removeAt = <T,>(items: T[], index: number): T[] => items.filter((_, i) => i !== index);

// Short words added one at a time (Enter or comma), shown as chips.
const ChipInput = ({ label, chips, onChange }: { label: string; chips: string[]; onChange: (chips: string[]) => void }) => {
  const [typed, setTyped] = useState('');
  const add = () => {
    const chip = typed.trim();
    if (chip && !chips.includes(chip)) {
      onChange([...chips, chip]);
    }
    setTyped('');
  };
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {chips.map(chip => (
        <span key={chip} className="flex items-center gap-1 rounded-full bg-slate-800 px-2.5 py-1 text-xs text-slate-200">
          {chip}
          <button type="button" aria-label={`Remove ${chip}`} onClick={() => onChange(chips.filter(item => item !== chip))} className="text-slate-500 hover:text-slate-200">✕</button>
        </span>
      ))}
      <input
        aria-label={label}
        placeholder={`${label.split(' ').pop()}, then Enter`}
        value={typed}
        onChange={event => setTyped(event.target.value.replace(/,/g, ''))}
        onKeyDown={event => {
          if (event.key === 'Enter' || event.key === ',') {
            event.preventDefault();
            add();
          }
        }}
        onBlur={add}
        className="min-w-[8rem] flex-1 rounded-lg border border-slate-800 bg-black/30 px-2 py-1 text-xs outline-none focus:border-amber-500/50"
      />
    </div>
  );
};

const EnemyFields = ({ prefix, enemy, onChange, onRemove }: { prefix: string; enemy: EnemyDraft; onChange: (patch: Partial<EnemyDraft>) => void; onRemove: () => void }) => {
  const setWeakness = (index: number, patch: Partial<WeaknessDraft>) => onChange({ weaknesses: replaceAt(enemy.weaknesses, index, patch) });
  return (
    <div className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/60 p-3">
      <div className="flex gap-2">
        <input aria-label={`${prefix} name`} placeholder="Enemy name" value={enemy.name} onChange={event => onChange({ name: event.target.value })} className={`${inputClass} flex-1`} />
        <select aria-label={`${prefix} role`} value={enemy.role} onChange={event => onChange({ role: event.target.value as EnemyRole })} className={selectClass}>
          {ENEMY_ROLES.map(role => <option key={role} value={role}>{role}</option>)}
        </select>
        <button type="button" aria-label={`Remove ${prefix.toLowerCase()}`} onClick={onRemove} className={removeButton}>✕</button>
      </div>
      <p className="text-xs text-slate-500">{ROLE_HINTS[enemy.role]}</p>
      {enemy.weaknesses.map((weakness, index) => (
        <div key={index} className="flex gap-2">
          <input aria-label={`${prefix} weakness ${index + 1}`} placeholder="Weakness, like mirror flash" value={weakness.label} onChange={event => setWeakness(index, { label: event.target.value })} className={`${inputClass} flex-1`} />
          <select aria-label={`${prefix} weakness ${index + 1} school`} value={weakness.school} onChange={event => setWeakness(index, { school: event.target.value as WeaknessDraft['school'] })} className={selectClass}>
            <option value="">Story only</option>
            {TRAIT_SCHOOLS.map(school => <option key={school} value={school}>{school}</option>)}
          </select>
          <button type="button" aria-label={`Remove ${prefix.toLowerCase()} weakness ${index + 1}`} onClick={() => onChange({ weaknesses: removeAt(enemy.weaknesses, index) })} className={removeButton}>✕</button>
        </div>
      ))}
      <button type="button" onClick={() => onChange({ weaknesses: [...enemy.weaknesses, { label: '', school: '' }] })} className={smallButton}>Add a weakness</button>
      <ChipInput label={`${prefix} traits`} chips={enemy.traits} onChange={traits => onChange({ traits })} />
    </div>
  );
};

const AreaFields = ({ prefix, area, onChange, onRemove }: { prefix: string; area: AreaDraft; onChange: (patch: Partial<AreaDraft>) => void; onRemove: () => void }) => (
  <div className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/60 p-3">
    <div className="flex gap-2">
      <input aria-label={`${prefix} name`} placeholder="Area, like Collapsed Root Bridge" value={area.label} onChange={event => onChange({ label: event.target.value })} className={`${inputClass} flex-1`} />
      <button type="button" aria-label={`Remove ${prefix.toLowerCase()}`} onClick={onRemove} className={removeButton}>✕</button>
    </div>
    <ChipInput label={`${prefix} tags`} chips={area.tags} onChange={tags => onChange({ tags })} />
  </div>
);

const EncounterCard = ({ number, draft, onChange, onRemove }: { number: number; draft: EncounterDraft; onChange: (patch: Partial<EncounterDraft>) => void; onRemove: () => void }) => {
  const prefix = `Encounter ${number}`;
  return (
    <div className="space-y-3 rounded-2xl border border-slate-800 bg-slate-900/60 p-4">
      <div className="flex gap-2">
        <input aria-label={`${prefix} name`} placeholder="Encounter name, like Thornwood Guardian" value={draft.name} onChange={event => onChange({ name: event.target.value })} className={`${inputClass} flex-1 font-bold`} />
        <button type="button" aria-label={`Remove encounter ${number}`} onClick={onRemove} className={removeButton}>✕</button>
      </div>
      <input aria-label={`${prefix} starts when`} placeholder="When it starts, like: when the party enters the Thornwood" value={draft.triggerHint} onChange={event => onChange({ triggerHint: event.target.value })} className={inputClass} />
      <input aria-label={`${prefix} objective`} placeholder="Goal other than winning the fight (optional)" value={draft.objective} onChange={event => onChange({ objective: event.target.value })} className={inputClass} />
      <input aria-label={`${prefix} loot`} placeholder="A reward item (optional)" value={draft.lootHint} onChange={event => onChange({ lootHint: event.target.value })} className={inputClass} />
      <div className="flex flex-wrap gap-2">
        <select aria-label={`${prefix} stage`} value={draft.stage} onChange={event => onChange({ stage: event.target.value as EncounterDraft['stage'] })} className={selectClass}>
          <option value="">Any stage</option>
          {ENCOUNTER_STAGES.map(stage => <option key={stage} value={stage}>{STAGE_LABELS[stage]}</option>)}
        </select>
        <select aria-label={`${prefix} level`} value={draft.minLevel ?? ''} onChange={event => onChange({ minLevel: event.target.value ? Number(event.target.value) : null })} className={selectClass}>
          <option value="">From the start</option>
          {LEVELS.map(level => <option key={level} value={level}>From level {level}</option>)}
        </select>
      </div>
      <p className="text-xs font-black uppercase tracking-widest text-slate-500">Enemies</p>
      {draft.enemies.map((enemy, index) => (
        <EnemyFields
          key={index}
          prefix={`${prefix} enemy ${index + 1}`}
          enemy={enemy}
          onChange={patch => onChange({ enemies: replaceAt(draft.enemies, index, patch) })}
          onRemove={() => onChange({ enemies: removeAt(draft.enemies, index) })}
        />
      ))}
      <button type="button" onClick={() => onChange({ enemies: [...draft.enemies, emptyEnemy()] })} className={smallButton}>Add an enemy</button>
      <p className="text-xs font-black uppercase tracking-widest text-slate-500">Areas</p>
      {draft.areas.map((area, index) => (
        <AreaFields
          key={index}
          prefix={`${prefix} area ${index + 1}`}
          area={area}
          onChange={patch => onChange({ areas: replaceAt(draft.areas, index, patch) })}
          onRemove={() => onChange({ areas: removeAt(draft.areas, index) })}
        />
      ))}
      <button type="button" onClick={() => onChange({ areas: [...draft.areas, emptyArea()] })} className={smallButton}>Add an area</button>
    </div>
  );
};

export const EncounterBuilder = ({ drafts, onChange }: { drafts: EncounterDraft[]; onChange: (drafts: EncounterDraft[]) => void }) => (
  <div className="space-y-3">
    <FieldLabel
      label="Encounters"
      hint="Up to 4 set encounters. The story starts each one once, when the party reaches the scene in 'when it starts' (a place or moment, not an instruction). Give each repeat a distinct name, like Goblin Patrol - Forest Gate."
    />
    {drafts.map((draft, index) => (
      <EncounterCard
        key={index}
        number={index + 1}
        draft={draft}
        onChange={patch => onChange(replaceAt(drafts, index, patch))}
        onRemove={() => onChange(removeAt(drafts, index))}
      />
    ))}
    {drafts.length < MAX_ENCOUNTERS
      ? <button type="button" onClick={() => onChange([...drafts, emptyEncounter()])} className={smallButton}>Add an encounter</button>
      : <p className="text-xs text-slate-500">That is the most encounters an adventure can hold: 4.</p>}
  </div>
);
