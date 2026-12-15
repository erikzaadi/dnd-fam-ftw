import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { describe, expect, it } from 'vitest';
import { checkDmPrep } from './dmPrepCheck.js';

// The brief written exactly like DM_PREP.md: its format block, location gate example and
// encounter seed example, taken from the doc so the two can't drift apart.
const docBlocks = (): string[] => {
  const doc = fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../DM_PREP.md'), 'utf8');
  const blocks: string[] = [];
  let current: string[] | null = null;
  for (const line of doc.split('\n')) {
    if (line.startsWith('```')) {
      if (current) {
        blocks.push(current.join('\n'));
      }
      current = current ? null : [];
    } else if (current) {
      current.push(line);
    }
  }
  return blocks;
};
const docBlock = (start: string): string => {
  const block = docBlocks().find(text => text.startsWith(start));
  if (!block) {
    throw new Error(`DM_PREP.md has no example starting with ${start}`);
  }
  return block;
};
const DOC_BRIEF = [docBlock('PREMISE:'), docBlock('LOCATIONS: 1)'), docBlock('ENCOUNTER_SEEDS:')].join('\n');

const enemy = { name: 'Clangor', role: 'boss' };
const seed = (overrides: Record<string, unknown> = {}) => ({ name: 'Belfry Ambush', triggerHint: 'in the tower', enemies: [enemy], ...overrides });
const withSeeds = (seeds: unknown[], prose = 'PREMISE: Bells.\nVILLAIN: Clangor.') => `${prose}\n\nENCOUNTER_SEEDS:\n${JSON.stringify(seeds)}`;

describe('checkDmPrep', () => {
  it('passes the DM_PREP.md example with no warnings', () => {
    const result = checkDmPrep(DOC_BRIEF, 'long_lived');
    expect(result.warnings).toEqual([]);
    expect(result.sections).toEqual([
      'PREMISE', 'TONE', 'VILLAIN', 'RECURRING NPCS', 'FACTIONS', 'LOCATIONS', 'SETUP/PAYOFF',
      'SECRETS', 'ENCOUNTERS', 'TREASURE', 'TRAIT THEMES', 'STAGES', 'DM NOTE',
    ]);
    expect(result.hasSeedBlock).toBe(true);
    expect(result.seeds).toEqual([{ name: 'Thornwood Guardian', enemyCount: 2, roles: ['boss', 'minion'] }]);
    expect(result.skippedSeeds).toEqual([]);
    expect(result.gates).toEqual([{ name: 'The Mansion', minLevel: 3 }, { name: 'Ember Spire', minLevel: 7 }]);
  });

  it('gives plain prose no warnings', () => {
    expect(checkDmPrep('A grumpy dragon stole every bell in Tinkerdale.', 'one_evening')).toEqual({
      sections: [], hasSeedBlock: false, seeds: [], skippedSeeds: [], gates: [], warnings: [],
    });
  });

  it('warns about a missing premise or villain once sections are used', () => {
    expect(checkDmPrep('TONE: cozy.\nLOCATIONS: the mill.').warnings).toEqual(['No premise section.', 'No villain section.']);
  });

  it('reads labels in Markdown and lower case, and ignores labels inside the seed JSON', () => {
    const result = checkDmPrep(withSeeds([seed({ objective: 'VILLAIN: not a section' })], '**Premise:** Bells.\n## Villain: Clangor\nTonights objective: ring the bell'));
    expect(result.sections).toEqual(['PREMISE', 'VILLAIN', "TONIGHT'S OBJECTIVE"]);
  });

  it('warns when the seed JSON cannot be read', () => {
    const result = checkDmPrep('PREMISE: Bells.\nVILLAIN: Clangor.\nENCOUNTER_SEEDS:\n[{ "name": ');
    expect(result.hasSeedBlock).toBe(true);
    expect(result.warnings).toEqual(['Seed JSON could not be read: it must be one JSON array after ENCOUNTER_SEEDS:.']);
  });

  it('reads a fenced seed block', () => {
    const result = checkDmPrep(`PREMISE: Bells.\nVILLAIN: Clangor.\nENCOUNTER_SEEDS:\n\`\`\`json\n${JSON.stringify([seed()])}\n\`\`\``);
    expect(result.seeds.map(found => found.name)).toEqual(['Belfry Ambush']);
  });

  it('warns about an empty seed list', () => {
    expect(checkDmPrep(withSeeds([])).warnings).toEqual(['The seed list is empty.']);
  });

  it('names each skipped seed and why', () => {
    const result = checkDmPrep(withSeeds([
      seed({ name: '  ' }),
      seed({ name: 'Empty Tower', enemies: [] }),
      seed({ name: 'Nameless Foe', enemies: [{ name: '', role: 'boss' }] }),
      seed({ name: 'Dragon Role', enemies: [{ name: 'Clangor', role: 'dragon' }] }),
      seed({ name: 'Odd School', enemies: [{ ...enemy, weaknesses: [{ label: 'lullaby', school: 'music' }] }] }),
      'not a seed',
    ]));
    expect(result.seeds).toEqual([]);
    expect(result.skippedSeeds).toEqual([
      { index: 0, reason: 'no_name' },
      { index: 1, name: 'Empty Tower', reason: 'no_enemy' },
      { index: 2, name: 'Nameless Foe', reason: 'no_enemy' },
      { index: 3, name: 'Dragon Role', reason: 'bad_role' },
      { index: 4, name: 'Odd School', reason: 'invalid', field: 'enemies.0.weaknesses.0.school' },
      { index: 5, reason: 'invalid' },
    ]);
    expect(result.warnings).toEqual([
      'Seed 1 is skipped: it has no name.',
      'Seed "Empty Tower" is skipped: it needs at least one enemy with a name.',
      'Seed "Nameless Foe" is skipped: it needs at least one enemy with a name.',
      'Seed "Dragon Role" is skipped: an enemy role is not minion, standard, elite, boss or hazard.',
      'Seed "Odd School" is skipped: a field does not fit the seed format (enemies.0.weaknesses.0.school).',
      'Seed 6 is skipped: a field does not fit the seed format.',
    ]);
  });

  it('uses only the first 4 seeds', () => {
    const result = checkDmPrep(withSeeds([1, 2, 3, 4, 5].map(n => seed({ name: `Seed ${n}` }))));
    expect(result.seeds.map(found => found.name)).toEqual(['Seed 1', 'Seed 2', 'Seed 3', 'Seed 4']);
    expect(result.skippedSeeds).toEqual([{ index: 4, name: 'Seed 5', reason: 'over_limit' }]);
    expect(result.warnings).toEqual(['5 seeds, only the first 4 are used.']);
  });

  it('reports stage and minLevel, and warns about long-lived parts in a one-evening brief', () => {
    const prose = 'PREMISE: Bells.\nVILLAIN: Clangor.\nLOCATIONS: The Mansion (level 3+) - creaky.\nTRAIT THEMES: the Bell Order teaches sound magic.';
    const brief = withSeeds([seed({ stage: 'Mid', minLevel: 4, enemies: [enemy, { name: 'Tin Imp', role: 'minion' }] })], prose);
    const oneEvening = checkDmPrep(brief, 'one_evening');
    expect(oneEvening.seeds).toEqual([{ name: 'Belfry Ambush', enemyCount: 2, roles: ['boss', 'minion'], stage: 'mid', minLevel: 4 }]);
    expect(oneEvening.gates).toEqual([{ name: 'The Mansion', minLevel: 3 }]);
    expect(oneEvening.warnings).toEqual([
      'Stage and minLevel only matter in long-lived adventures.',
      'Location gates only matter in long-lived adventures.',
      'Trait themes only matter in long-lived adventures.',
    ]);
    expect(checkDmPrep(brief, 'long_lived').warnings).toEqual([]);
    expect(checkDmPrep(brief).warnings).toEqual([]);
  });
});
