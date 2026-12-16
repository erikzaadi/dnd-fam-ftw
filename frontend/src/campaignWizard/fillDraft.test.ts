import { describe, expect, it } from 'vitest';
import type { EncounterSeed } from '@dnd-fam-ftw/shared';
import { applyDraft, draftRequest, missingParts } from './fillDraft';
import { defaultWizardAnswers, emptyWizardStory } from './wizardAnswers';
import type { WizardAnswers, WizardStory } from './wizardAnswers';
import { emptyEncounter, seedToDraft } from './encounterDrafts';

const seed = (name: string): EncounterSeed => ({ name, triggerHint: `when ${name} shows up`, enemies: [{ name: `${name} boss`, role: 'boss' }], areas: [] });

const advanced = (story: Partial<WizardStory>, idea = 'Lost bells'): WizardAnswers => ({
  ...defaultWizardAnswers('balanced'),
  flow: 'advanced',
  step: 1,
  idea,
  story: { ...emptyWizardStory(), ...story },
});

describe('fillDraft', () => {
  it('asks only for the empty parts of the chosen steps', () => {
    const story = { ...emptyWizardStory(), tone: 'Cozy', people: 'Mira' };
    expect(missingParts(story, ['world'])).toEqual(['PREMISE']);
    expect(missingParts(story, ['people'])).toEqual(['FACTIONS']);
    expect(missingParts(story, ['places', 'encounters'])).toEqual(['LOCATIONS', 'ENCOUNTERS', 'ENCOUNTER_SEEDS']);
    const full = { ...story, encounters: 'A maze', encounterDrafts: ['a', 'b', 'c', 'd'].map(name => seedToDraft(seed(name))) };
    expect(missingParts(full, ['encounters'])).toEqual([]);
  });

  it('sends the answers as long-lived, leaving out an idea-only premise', () => {
    const answers = advanced({ villain: 'Clangor', encounterDrafts: [seedToDraft(seed('Bridge'))] });
    const request = draftRequest(answers, ['PREMISE', 'TONE']);
    expect(request).toMatchObject({ worldDescription: 'Lost bells', adventureFormat: 'long_lived', only: ['PREMISE', 'TONE'] });
    expect(request.answers).toEqual({ VILLAIN: 'Clangor' });
    expect(request.seeds?.map(item => item.name)).toEqual(['Bridge']);
    expect(draftRequest(advanced({ world: 'Tinkerdale' }), ['TONE']).answers).toEqual({ PREMISE: 'Lost bells Tinkerdale' });
  });

  it('fills only empty fields and keeps text typed while waiting', () => {
    const before = { ...emptyWizardStory(), tone: 'Cozy' };
    const result = { brief: 'PREMISE: Lost bells. The village of Tinkerdale.\nTONE: Grim\nVILLAIN: Clangor', seeds: null };
    const filled = applyDraft(before, 'Lost bells', result, ['PREMISE', 'TONE']);
    expect(filled).toEqual({ ...before, world: 'The village of Tinkerdale.' });
    const typedMeanwhile = applyDraft({ ...before, world: 'Mine' }, 'Lost bells', result, ['PREMISE', 'TONE']);
    expect(typedMeanwhile.world).toBe('Mine');
  });

  it('adds drafted encounters after the player\'s, up to four, replacing blank ones', () => {
    const before = { ...emptyWizardStory(), encounterDrafts: [seedToDraft(seed('Bridge')), emptyEncounter()] };
    const result = { brief: '', seeds: [seed('Bridge'), seed('Cave'), seed('Tower'), seed('Spire'), seed('Moon')] };
    const filled = applyDraft(before, '', result, ['ENCOUNTER_SEEDS']);
    expect(filled.encounterDrafts.map(draft => draft.name)).toEqual(['Bridge', 'Cave', 'Tower', 'Spire']);
    expect(filled.encounterDrafts[1].enemies).toEqual([{ name: 'Cave boss', role: 'boss', weaknesses: [], traits: [] }]);
  });
});
