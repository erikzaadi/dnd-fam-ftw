import { beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { assembleDraftedBrief, mergeDraftedSeeds, splitBriefSections } from './campaignBriefDraft.js';
import { buildCampaignBriefPrompt, StorySummaryService } from './storySummaryService.js';
import { sessionRepository } from '../repositories/sessionRepository.js';
import type { EncounterSeed } from '../types.js';

const seed = (name: string): EncounterSeed => ({ name, triggerHint: 'in the tower', enemies: [{ name: `${name} Foe`, role: 'boss' }], areas: [] });

const VILLAIN = 'Clangor, a lonely dragon who steals bells because the silence scares him. He hums when nervous.';
const LOCATIONS = '1) Tinkerdale Square - empty bell frames; 2) The Mansion (level 3+) - creaky; 3) Clangor\'s Roost';

describe('splitBriefSections', () => {
  it('reads labelled sections, also in Markdown and lower case, and drops text before the first', () => {
    expect(splitBriefSections('Here is your brief!\n**Premise:** Bells are gone.\nThe festival is tomorrow.\n## villain: Clangor\nRecurring NPCs: Mayor Pip')).toEqual({
      'PREMISE': 'Bells are gone.\nThe festival is tomorrow.',
      'VILLAIN': 'Clangor',
      'RECURRING NPCS': 'Mayor Pip',
    });
  });
});

describe('assembleDraftedBrief', () => {
  it('puts the player text back word for word in format order, whatever the model wrote', () => {
    const drafted = 'VILLAIN: A rewritten villain.\nPREMISE: The bells are gone.\nTONE: Cozy.';
    expect(assembleDraftedBrief(drafted, { VILLAIN }, undefined)).toBe(`PREMISE: The bells are gone.\nTONE: Cozy.\nVILLAIN: ${VILLAIN}`);
  });

  it('keeps only the asked parts', () => {
    const drafted = 'PREMISE: The bells are gone.\nTONE: Cozy.\nSECRETS: The mayor sold the bells.';
    expect(assembleDraftedBrief(drafted, { VILLAIN }, ['TONE', 'VILLAIN'])).toBe(`TONE: Cozy.\nVILLAIN: ${VILLAIN}`);
  });
});

describe('mergeDraftedSeeds', () => {
  it('keeps the player seeds first, skips drafted ones with their names and caps at 4', () => {
    const merged = mergeDraftedSeeds([seed('Belfry'), seed('Market')], [seed('belfry'), seed('Roost'), seed('Mill'), seed('Bridge')]);
    expect(merged?.map(found => found.name)).toEqual(['Belfry', 'Market', 'Roost', 'Mill']);
    expect(mergeDraftedSeeds(undefined, null)).toBeNull();
  });
});

describe('buildCampaignBriefPrompt', () => {
  it('hands the model the player text and asks only for the missing sections', () => {
    const prompt = buildCampaignBriefPrompt({ worldDescription: 'A village of bells', answers: { VILLAIN, LOCATIONS: `LOCATIONS: ${LOCATIONS}`, TONE: '   ' } })!;
    expect(prompt).toContain('The player already wrote these parts of the brief. Do not write these sections again.');
    expect(prompt).toContain(`VILLAIN: ${VILLAIN}\nLOCATIONS: ${LOCATIONS}`);
    const format = prompt.slice(prompt.indexOf('Use this format exactly:'));
    expect(format).not.toMatch(/^VILLAIN:/m);
    expect(format).not.toMatch(/^LOCATIONS:/m);
    expect(format).toMatch(/^TONE:/m);
    expect(format).toContain('ENCOUNTER_SEEDS:');
  });

  it('asks only for the parts in only, and for new seeds next to the player ones', () => {
    const prompt = buildCampaignBriefPrompt({ only: ['SECRETS', 'ENCOUNTER_SEEDS'], seeds: [seed('Belfry')] })!;
    const format = prompt.slice(prompt.indexOf('Use this format exactly:'));
    expect(format.match(/^[A-Z][A-Z_ /']+:/gm)).toEqual(['SECRETS:', 'ENCOUNTER_SEEDS:']);
    expect(prompt).toContain('"name":"Belfry"');
    expect(prompt).toContain('at most 3');
  });

  it('has nothing to draft when the player wrote every asked part', () => {
    expect(buildCampaignBriefPrompt({ only: ['VILLAIN'], answers: { VILLAIN } })).toBeNull();
    expect(buildCampaignBriefPrompt({ only: ['ENCOUNTER_SEEDS'], seeds: ['A', 'B', 'C', 'D'].map(seed) })).toBeNull();
  });
});

describe('StorySummaryService.draftCampaignBrief', () => {
  let callSummarize: MockInstance;
  let patchSession: MockInstance;

  beforeEach(() => {
    vi.restoreAllMocks();
    callSummarize = vi.spyOn(StorySummaryService as unknown as { callSummarize: (prompt: string) => Promise<string> }, 'callSummarize');
    patchSession = vi.spyOn(sessionRepository, 'patchSession').mockResolvedValue(undefined);
  });

  it('returns the player answers unchanged and the drafted rest, storing nothing', async () => {
    callSummarize.mockResolvedValue(`PREMISE: The bells are gone.\nVILLAIN: A shorter Clangor.\nTONE: Cozy.\nENCOUNTER_SEEDS:\n${JSON.stringify([seed('Roost')])}`);
    const result = await StorySummaryService.draftCampaignBrief({ answers: { VILLAIN }, seeds: [seed('Belfry')] });
    expect(result!.brief).toBe(`PREMISE: The bells are gone.\nTONE: Cozy.\nVILLAIN: ${VILLAIN}`);
    expect(result!.seeds?.map(found => found.name)).toEqual(['Belfry', 'Roost']);
    expect(patchSession).not.toHaveBeenCalled();
  });

  it('limits the reply to only, with no seeds when they were not asked for', async () => {
    callSummarize.mockResolvedValue('TONE: Cozy.\nSECRETS: The mayor sold the bells.\nENCOUNTER_SEEDS:\n[]');
    const result = await StorySummaryService.draftCampaignBrief({ answers: { VILLAIN }, only: ['SECRETS'] });
    expect(result).toEqual({ brief: 'SECRETS: The mayor sold the bells.', seeds: null });
  });

  it('makes no AI call when there is nothing to draft', async () => {
    const result = await StorySummaryService.draftCampaignBrief({ answers: { VILLAIN }, only: ['VILLAIN'] });
    expect(result).toEqual({ brief: `VILLAIN: ${VILLAIN}`, seeds: null });
    expect(callSummarize).not.toHaveBeenCalled();
  });

  it('returns the parsed reply as is without answers, as the existing callers get it', async () => {
    callSummarize.mockResolvedValue(`Intro line\nPREMISE: The bells are gone.\nENCOUNTER_SEEDS:\n${JSON.stringify([seed('Roost')])}`);
    const result = await StorySummaryService.draftCampaignBrief({ worldDescription: 'Bells' });
    expect(result).toEqual({ brief: 'Intro line\nPREMISE: The bells are gone.', seeds: [seed('Roost')] });
  });

  it('answers null for an empty reply', async () => {
    callSummarize.mockResolvedValue('');
    expect(await StorySummaryService.draftCampaignBrief({ answers: { VILLAIN } })).toBeNull();
  });
});
