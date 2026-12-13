import { describe, expect, it } from 'vitest';
import type { EncounterSeed } from '@dnd-fam-ftw/shared';
import { availableEncounterSeeds, normalizeEncounterSeeds, stageForLevel } from './encounterSeeds.js';

const goodSeed = {
  name: 'Thornwood Guardian',
  triggerHint: 'when the party enters the Thornwood',
  enemies: [{ name: 'Vine Beast', role: 'standard', avatarUrl: 'https://img/vine.png' }],
  areas: [{ label: 'Writhing Roots', tags: ['hazard'], imageUrl: 'https://img/roots.png' }],
};

describe('normalizeEncounterSeeds', () => {
  it('gives a seed without areas an empty areas list', () => {
    const { areas: _areas, ...noAreas } = goodSeed;
    expect(normalizeEncounterSeeds([noAreas])?.[0].areas).toEqual([]);
  });

  it('keeps valid siblings and drops malformed seeds', () => {
    const seeds = normalizeEncounterSeeds([
      goodSeed,
      { ...goodSeed, name: 'No Enemies', enemies: undefined },
      { ...goodSeed, name: 'Empty Enemies', enemies: [] },
      { ...goodSeed, name: '  ' },
      { ...goodSeed, name: 'Bad Role', enemies: [{ name: 'X', role: 'dragon' }] },
      { ...goodSeed, name: 'Nameless Enemy', enemies: [{ name: '', role: 'boss' }] },
      'not a seed',
    ]);
    expect(seeds?.map(seed => seed.name)).toEqual(['Thornwood Guardian']);
  });

  it('keeps stored picture urls', () => {
    const [seed] = normalizeEncounterSeeds([goodSeed])!;
    expect(seed.enemies[0].avatarUrl).toBe('https://img/vine.png');
    expect(seed.areas[0].imageUrl).toBe('https://img/roots.png');
  });

  it('parses at most four seeds', () => {
    const many = Array.from({ length: 6 }, (_, i) => ({ ...goodSeed, name: `Seed ${i}` }));
    expect(normalizeEncounterSeeds(many)).toHaveLength(4);
  });

  it('returns null for non-arrays and when nothing is usable', () => {
    expect(normalizeEncounterSeeds({ name: 'oops' })).toBeNull();
    expect(normalizeEncounterSeeds([{ name: 'no enemies' }])).toBeNull();
  });
});

describe('encounter seed stage and minLevel', () => {
  it('parses stage in any case and a whole-number minLevel', () => {
    const [seed] = normalizeEncounterSeeds([{ ...goodSeed, stage: 'Climax', minLevel: 7 }])!;
    expect(seed.stage).toBe('climax');
    expect(seed.minLevel).toBe(7);
  });

  it('drops a bad stage or minLevel but keeps the seed', () => {
    const seeds = normalizeEncounterSeeds([
      { ...goodSeed, name: 'Bad Stage', stage: 'finale' },
      { ...goodSeed, name: 'Too High', minLevel: 11 },
      { ...goodSeed, name: 'Not A Number', minLevel: 'three' },
    ])!;
    expect(seeds.map(seed => seed.name)).toEqual(['Bad Stage', 'Too High', 'Not A Number']);
    expect(seeds.every(seed => seed.stage === undefined && seed.minLevel === undefined)).toBe(true);
  });

  it('leaves seeds without the fields as they were', () => {
    const [seed] = normalizeEncounterSeeds([goodSeed])!;
    expect(JSON.parse(JSON.stringify(seed))).not.toHaveProperty('stage');
    expect(JSON.parse(JSON.stringify(seed))).not.toHaveProperty('minLevel');
  });
});

describe('stageForLevel', () => {
  it('uses the same bands as the difficulty offset', () => {
    expect([1, 3, 4, 6, 7, 10].map(stageForLevel)).toEqual(['early', 'early', 'mid', 'mid', 'climax', 'climax']);
  });
});

describe('availableEncounterSeeds', () => {
  const seed = (name: string, extra: Partial<EncounterSeed> = {}): EncounterSeed => ({
    name,
    triggerHint: '',
    enemies: [{ name: `${name} foe`, role: 'standard' }],
    areas: [],
    ...extra,
  });
  const party = (...levels: number[]) => levels.map(level => ({ level }));
  const seeds = [
    seed('Climax Dragon', { stage: 'climax', minLevel: 7 }),
    seed('Plain Ambush'),
    seed('Mid Mansion', { stage: 'mid', minLevel: 4 }),
    seed('Early Rats', { stage: 'early' }),
  ];
  const names = (list: EncounterSeed[] | undefined) => list?.map(item => item.name);

  it('keeps every seed in order for one-evening adventures', () => {
    expect(names(availableEncounterSeeds(seeds, 'one_evening', party(1)))).toEqual(names(seeds));
    expect(names(availableEncounterSeeds(seeds, undefined, party(1)))).toEqual(names(seeds));
  });

  it('leaves out seeds above the party average level', () => {
    expect(names(availableEncounterSeeds(seeds, 'long_lived', party(1, 2)))).toEqual(['Early Rats', 'Plain Ambush']);
    expect(names(availableEncounterSeeds(seeds, 'long_lived', party(4, 5)))).toEqual(['Mid Mansion', 'Plain Ambush', 'Early Rats']);
  });

  it('puts the stage that fits the party first, then unstaged, then other stages', () => {
    expect(names(availableEncounterSeeds(seeds, 'long_lived', party(8, 7)))).toEqual(['Climax Dragon', 'Plain Ambush', 'Mid Mansion', 'Early Rats']);
  });

  it('keeps seeds without the fields in their order', () => {
    const plain = [seed('A'), seed('B'), seed('C')];
    expect(names(availableEncounterSeeds(plain, 'long_lived', party(9)))).toEqual(['A', 'B', 'C']);
  });

  it('passes through a missing seed list', () => {
    expect(availableEncounterSeeds(undefined, 'long_lived', party(3))).toBeUndefined();
  });
});
