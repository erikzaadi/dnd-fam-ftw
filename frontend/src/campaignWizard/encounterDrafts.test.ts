import { describe, expect, it } from 'vitest';
import { draftsToSeeds, emptyEncounter, emptyEnemy, readEncounterDrafts } from './encounterDrafts';
import type { EncounterDraft } from './encounterDrafts';

const draft = (patch: Partial<EncounterDraft>): EncounterDraft => ({ ...emptyEncounter(), ...patch });

describe('draftsToSeeds', () => {
  it('trims text and leaves empty values out instead of writing null', () => {
    const seeds = draftsToSeeds([draft({
      name: ' Bridge Ambush ',
      triggerHint: 'when the party crosses the bridge',
      lootHint: '  ',
      stage: 'early',
      enemies: [
        { name: 'Rust Boss', role: 'elite', weaknesses: [{ label: 'oil can', school: 'mechanical' }, { label: 'old oath', school: '' }, { label: ' ', school: 'fire' }], traits: ['loud', ' '] },
        { name: 'Rust Rat', role: 'minion', weaknesses: [], traits: [] },
        { ...emptyEnemy() },
      ],
      areas: [{ label: 'Planks', tags: ['unstable'] }, { label: '', tags: ['dark'] }],
    })]);
    expect(seeds).toEqual([{
      name: 'Bridge Ambush',
      triggerHint: 'when the party crosses the bridge',
      stage: 'early',
      enemies: [
        { name: 'Rust Boss', role: 'elite', weaknesses: [{ label: 'oil can', school: 'mechanical' }, { label: 'old oath' }], traits: ['loud'] },
        { name: 'Rust Rat', role: 'minion' },
      ],
      areas: [{ label: 'Planks', tags: ['unstable'] }],
    }]);
    expect(JSON.stringify(seeds)).not.toContain('null');
  });

  it('drops untouched encounters and keeps at most 4', () => {
    expect(draftsToSeeds([emptyEncounter()])).toEqual([]);
    const five = [1, 2, 3, 4, 5].map(n => draft({ name: `Fight ${n}`, minLevel: n }));
    expect(draftsToSeeds(five).map(seed => [seed.name, seed.minLevel])).toEqual([['Fight 1', 1], ['Fight 2', 2], ['Fight 3', 3], ['Fight 4', 4]]);
  });
});

describe('readEncounterDrafts', () => {
  it('reads stored drafts field by field', () => {
    const stored = draft({ name: 'Ambush', enemies: [{ name: 'Rat', role: 'minion', weaknesses: [{ label: 'cheese', school: 'nature' }], traits: ['fast'] }], areas: [{ label: 'Planks', tags: ['dark'] }] });
    expect(readEncounterDrafts(JSON.parse(JSON.stringify([stored])))).toEqual([stored]);
    expect(readEncounterDrafts('nope')).toEqual([]);
    expect(readEncounterDrafts([{ name: 3, stage: 'late', minLevel: 'x', enemies: [{ role: 'king', weaknesses: [{ school: 'ice' }] }] }])).toEqual([
      draft({ enemies: [{ name: '', role: 'standard', weaknesses: [{ label: '', school: '' }], traits: [] }] }),
    ]);
  });
});
