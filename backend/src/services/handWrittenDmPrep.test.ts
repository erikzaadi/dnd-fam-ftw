import { describe, expect, it, vi } from 'vitest';
import { carryOverSeedPictures, joinDmPrep, splitHandWrittenDmPrep } from './handWrittenDmPrep.js';
import type { EncounterSeed } from '../types.js';

const seed: EncounterSeed = {
  name: 'Belfry Ambush',
  triggerHint: 'when the party climbs the bell tower',
  enemies: [{ name: 'Clangor', role: 'boss' }],
  areas: [{ label: 'Bell Loft', tags: [] }],
};

describe('splitHandWrittenDmPrep', () => {
  it('splits prose from a trailing ENCOUNTER_SEEDS block', () => {
    const result = splitHandWrittenDmPrep(`PREMISE: Bells.\n\nENCOUNTER_SEEDS:\n${JSON.stringify([seed])}`);
    expect(result).toEqual({ dmPrep: 'PREMISE: Bells.', seeds: [seed] });
  });

  it('reads a fenced block after the marker', () => {
    const result = splitHandWrittenDmPrep(`PREMISE: Bells.\nENCOUNTER_SEEDS:\n\`\`\`json\n${JSON.stringify([seed])}\n\`\`\``);
    expect(result.seeds).toEqual([seed]);
  });

  it('never takes a code block without the marker for seeds', () => {
    const text = `PREMISE: Bells.\n\`\`\`json\n${JSON.stringify([seed])}\n\`\`\``;
    expect(splitHandWrittenDmPrep(text)).toEqual({ dmPrep: text, seeds: null });
  });

  it('keeps the whole text when no seed in the block is usable', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const text = 'PREMISE: Bells.\nENCOUNTER_SEEDS:\n[{ "name": "No enemies" }]';
    expect(splitHandWrittenDmPrep(text)).toEqual({ dmPrep: text, seeds: null });
    warn.mockRestore();
  });

  it('drops picture addresses written in the text', () => {
    const withUrls = { ...seed, enemies: [{ name: 'Clangor', role: 'boss', avatarUrl: 'https://example.com/a.png' }], areas: [{ label: 'Bell Loft', tags: [], imageUrl: 'https://example.com/b.png' }] };
    const { seeds } = splitHandWrittenDmPrep(`ENCOUNTER_SEEDS:\n${JSON.stringify([withUrls])}`);
    expect(seeds).toEqual([seed]);
  });
});

describe('joinDmPrep', () => {
  it('puts the seeds back after the prose so the split reads them again', () => {
    const text = joinDmPrep('PREMISE: Bells.', [seed]);
    expect(splitHandWrittenDmPrep(text)).toEqual({ dmPrep: 'PREMISE: Bells.', seeds: [seed] });
  });

  it('leaves prose alone without seeds', () => {
    expect(joinDmPrep('PREMISE: Bells.\n', null)).toBe('PREMISE: Bells.');
    expect(joinDmPrep('PREMISE: Bells.', [])).toBe('PREMISE: Bells.');
  });
});

describe('carryOverSeedPictures', () => {
  it('keeps pictures of enemies and areas whose names match, ignoring case', () => {
    const previous: EncounterSeed[] = [{ ...seed, enemies: [{ name: 'Clangor', role: 'boss', avatarUrl: '/a.png' }], areas: [{ label: 'Bell Loft', tags: [], imageUrl: '/b.png' }] }];
    const next: EncounterSeed[] = [{ ...seed, enemies: [{ name: 'clangor', role: 'elite' }, { name: 'Tin Imp', role: 'minion' }], areas: [{ label: 'Belfry', tags: [] }] }];
    const result = carryOverSeedPictures(next, previous);
    expect(result[0].enemies).toEqual([{ name: 'clangor', role: 'elite', avatarUrl: '/a.png' }, { name: 'Tin Imp', role: 'minion' }]);
    expect(result[0].areas).toEqual([{ label: 'Belfry', tags: [] }]);
  });
});
