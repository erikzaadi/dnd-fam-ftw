import { ENCOUNTER_STAGES, ENEMY_ROLES, MAX_ENCOUNTER_SEEDS, TRAIT_SCHOOLS } from '@dnd-fam-ftw/shared';
import type { EncounterSeed, EncounterStage, TraitSchool } from '@dnd-fam-ftw/shared';

// The encounter builder's form state. Every field is always present while editing;
// draftsToSeeds turns it into the seed JSON DM_PREP.md describes, leaving empty values out.

export type EnemyRole = EncounterSeed['enemies'][number]['role'];

export interface WeaknessDraft {
  label: string;
  school: TraitSchool | '';
}

export interface EnemyDraft {
  name: string;
  role: EnemyRole;
  weaknesses: WeaknessDraft[];
  traits: string[];
}

export interface AreaDraft {
  label: string;
  tags: string[];
  // Kept from a seed read back from DM Prep; the builder has no box for it.
  effect?: string;
}

export interface EncounterDraft {
  name: string;
  triggerHint: string;
  objective: string;
  lootHint: string;
  stage: EncounterStage | '';
  minLevel: number | null;
  enemies: EnemyDraft[];
  areas: AreaDraft[];
}

export const MAX_ENCOUNTERS = MAX_ENCOUNTER_SEEDS;

export const emptyEnemy = (): EnemyDraft => ({ name: '', role: 'standard', weaknesses: [], traits: [] });
export const emptyArea = (): AreaDraft => ({ label: '', tags: [] });
export const emptyEncounter = (): EncounterDraft => ({
  name: '', triggerHint: '', objective: '', lootHint: '', stage: '', minLevel: null, enemies: [emptyEnemy()], areas: [],
});

const words = (list: string[]): string[] => list.map(item => item.trim()).filter(Boolean);

// A draft with nothing typed in is left out; anything else becomes a seed, so the DM Prep
// check can say what is still missing (a name, an enemy).
export const isBlankDraft = (draft: EncounterDraft): boolean =>
  !draft.name.trim() && !draft.triggerHint.trim() && !draft.objective.trim() && !draft.lootHint.trim()
  && draft.enemies.every(enemy => !enemy.name.trim()) && draft.areas.every(area => !area.label.trim());

export const draftsToSeeds = (drafts: EncounterDraft[]): EncounterSeed[] =>
  drafts.filter(draft => !isBlankDraft(draft)).slice(0, MAX_ENCOUNTERS).map(draft => {
    const objective = draft.objective.trim();
    const lootHint = draft.lootHint.trim();
    return {
      name: draft.name.trim(),
      triggerHint: draft.triggerHint.trim(),
      enemies: draft.enemies.filter(enemy => enemy.name.trim()).map(enemy => {
        const weaknesses = enemy.weaknesses
          .filter(weakness => weakness.label.trim())
          .map(weakness => ({ label: weakness.label.trim(), ...(weakness.school ? { school: weakness.school } : {}) }));
        const traits = words(enemy.traits);
        return {
          name: enemy.name.trim(),
          role: enemy.role,
          ...(weaknesses.length > 0 ? { weaknesses } : {}),
          ...(traits.length > 0 ? { traits } : {}),
        };
      }),
      areas: draft.areas.filter(area => area.label.trim()).map(area => ({ label: area.label.trim(), tags: words(area.tags), ...(area.effect?.trim() ? { effect: area.effect.trim() } : {}) })),
      ...(objective ? { objective } : {}),
      ...(lootHint ? { lootHint } : {}),
      ...(draft.stage ? { stage: draft.stage } : {}),
      ...(draft.minLevel !== null ? { minLevel: draft.minLevel } : {}),
    };
  });

// Stored drafts are read field by field, so damaged or older answers fall back to empty.
const text = (value: unknown): string => typeof value === 'string' ? value : '';
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' ? value as Record<string, unknown> : {};
const oneOf = <T extends string>(value: unknown, allowed: readonly T[], fallback: T | ''): T | '' =>
  allowed.includes(value as T) ? value as T : fallback;

export const readEncounterDrafts = (value: unknown): EncounterDraft[] =>
  list(value).slice(0, MAX_ENCOUNTERS).map(item => {
    const draft = record(item);
    return {
      name: text(draft.name),
      triggerHint: text(draft.triggerHint),
      objective: text(draft.objective),
      lootHint: text(draft.lootHint),
      stage: oneOf(draft.stage, ENCOUNTER_STAGES, ''),
      minLevel: typeof draft.minLevel === 'number' && Number.isInteger(draft.minLevel) ? draft.minLevel : null,
      enemies: list(draft.enemies).map(raw => {
        const enemy = record(raw);
        return {
          name: text(enemy.name),
          role: oneOf(enemy.role, ENEMY_ROLES, 'standard') || 'standard',
          weaknesses: list(enemy.weaknesses).map(rawWeakness => {
            const weakness = record(rawWeakness);
            return { label: text(weakness.label), school: oneOf(weakness.school, TRAIT_SCHOOLS, '') };
          }),
          traits: list(enemy.traits).map(text).filter(Boolean),
        };
      }),
      areas: list(draft.areas).map(raw => {
        const area = record(raw);
        const effect = text(area.effect);
        return { label: text(area.label), tags: list(area.tags).map(text).filter(Boolean), ...(effect ? { effect } : {}) };
      }),
    };
  });

// A drafted seed as an encounter the player can edit, read the same careful way.
export const seedToDraft = (seed: EncounterSeed): EncounterDraft => readEncounterDrafts([seed])[0];
