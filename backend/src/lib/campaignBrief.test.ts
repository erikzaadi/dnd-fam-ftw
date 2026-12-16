import { describe, expect, it } from 'vitest';
import { answersToBrief, campaignAnswersToSections } from '@dnd-fam-ftw/shared';
import type { CampaignStoryAnswers } from '@dnd-fam-ftw/shared';
import { checkDmPrep } from './dmPrepCheck.js';
import { parseLocationGates } from './locationGates.js';

// answersToBrief (packages/shared/src/campaignBrief.ts) turns the campaign wizard's Advanced
// answers into DM Prep text (#175). Tested here so the brief can go through the game's check.

const FULL: CampaignStoryAnswers = {
  idea: 'A grumpy dragon stole every bell in Tinkerdale.',
  world: 'A valley of clockwork villages.',
  tone: 'Cozy and silly, no scary deaths.',
  villain: 'Clangor, a lonely dragon who wants someone to listen.',
  people: 'Mira the bellmaker, who helps.',
  factions: 'The Bell Order (ally); the Rust Gang (trouble).',
  places: [
    { name: 'Willow Market', description: 'a busy square' },
    { name: 'The Mansion', description: 'a creaky house on the hill', minLevel: 3 },
    { name: 'Ember Spire', minLevel: 7 },
  ],
  clues: 'A silver key in the market opens the Mansion cellar.',
  secrets: 'Clangor is Mira\'s lost pet.',
  traitThemes: 'The Bell Order teaches sound magic.',
  encounters: 'A rust gang ambush at the bridge.',
};

describe('answersToBrief', () => {
  it('writes every section in DM_PREP.md order', () => {
    const brief = answersToBrief(FULL);
    const labels = [...brief.matchAll(/^([A-Z/ ]+):/gm)].map(match => match[1]);
    expect(labels).toEqual(['PREMISE', 'TONE', 'VILLAIN', 'RECURRING NPCS', 'FACTIONS', 'LOCATIONS', 'SETUP/PAYOFF', 'SECRETS', 'ENCOUNTERS', 'TRAIT THEMES']);
    expect(brief).toContain('PREMISE: A grumpy dragon stole every bell in Tinkerdale. A valley of clockwork villages.');
    expect(brief).toContain('LOCATIONS:\n- Willow Market: a busy square\n- The Mansion (level 3+): a creaky house on the hill\n- Ember Spire (level 7+)');
  });

  it('passes the game check with every section and gate found', () => {
    const result = checkDmPrep(answersToBrief(FULL), 'long_lived');
    expect(result.sections).toEqual(['PREMISE', 'TONE', 'VILLAIN', 'RECURRING NPCS', 'FACTIONS', 'LOCATIONS', 'SETUP/PAYOFF', 'SECRETS', 'ENCOUNTERS', 'TRAIT THEMES']);
    expect(result.gates).toEqual([{ name: 'The Mansion', minLevel: 3 }, { name: 'Ember Spire', minLevel: 7 }]);
    expect(result.warnings).toEqual([]);
    expect(parseLocationGates(answersToBrief(FULL))).toEqual(result.gates);
  });

  it('gives an empty brief for empty answers and for an idea alone', () => {
    expect(answersToBrief({})).toBe('');
    expect(answersToBrief({ idea: 'Sky pirates', tone: '   ', places: [{ name: ' ' }] })).toBe('');
  });

  it('writes only the sections that have answers', () => {
    expect(answersToBrief({ idea: 'Sky pirates', villain: 'Captain Gale' })).toBe('PREMISE: Sky pirates\n\nVILLAIN: Captain Gale');
    expect(answersToBrief({ secrets: 'The map is fake.' })).toBe('SECRETS: The map is fake.');
  });

  it('keeps the player\'s text as written, trimmed', () => {
    const villain = 'Captain Gale:\n  wants the wind crystal,\n  hates parrots.';
    expect(campaignAnswersToSections({ villain: `  ${villain}  ` })).toEqual({ VILLAIN: villain });
    expect(answersToBrief({ villain })).toBe(`VILLAIN:\n${villain}`);
  });

  it('leaves out levels outside 1 to 10 and places without a name', () => {
    const brief = answersToBrief({ places: [{ name: 'Moon Gate', minLevel: 12 }, { name: 'Dock', minLevel: 0 }, { name: 'Cave', minLevel: 2.5 }, { name: '', minLevel: 3 }] });
    expect(brief).toBe('LOCATIONS:\n- Moon Gate\n- Dock\n- Cave');
  });
});
