import { describe, expect, it } from 'vitest';
import type { AdventureProgress, Character, EncounterState } from '../types.js';
import { buildAdventureProgress, createInitialArc } from './adventureLifecycleService.js';
import { chapterEncounterWins, settleEncounterXpOnFormatChange } from './encounterXpBackPay.js';

const encounter = (id: string, status: EncounterState['status']): EncounterState => ({ id, name: id, status, enemies: [], areas: [], round: 1 });

const hero = (id: string, xp = 0): Character => ({
  id,
  name: id,
  class: 'Rogue',
  species: 'Halfling',
  quirk: 'Hums',
  hp: 10,
  max_hp: 10,
  status: 'active',
  stats: { might: 1, magic: 1, mischief: 3 },
  inventory: [],
  xp,
  level: 1,
});

const progress = (format: AdventureProgress['format']): AdventureProgress =>
  buildAdventureProgress({ format, status: 'active', arc: createInitialArc(), partySize: 2 });

describe('chapterEncounterWins', () => {
  it('counts wins with a turn in this chapter, not escapes, ongoing fights or earlier chapters', () => {
    const encounters = [
      encounter('won-now', 'defeated'),
      encounter('fled-now', 'fled'),
      encounter('escaped', 'resolved'),
      encounter('ongoing', 'active'),
      encounter('won-last-chapter', 'surrendered'),
    ];
    expect(chapterEncounterWins(encounters, ['won-now', 'fled-now', 'escaped', 'ongoing'])).toEqual(['won-now', 'fled-now']);
  });
});

describe('settleEncounterXpOnFormatChange', () => {
  const party = [hero('pip'), hero('zara', 130)];

  it('pays every hero 25 XP per unpaid win when switching to long-lived', () => {
    const result = settleEncounterXpOnFormatChange({
      storedFormat: 'one_evening',
      storedPaidIds: ['old'],
      next: progress('long_lived'),
      party,
      chapterWins: ['old', 'a', 'b'],
    });
    expect(result.paidEncounterIds).toEqual(['a', 'b']);
    expect(result.adventure.xpPaidEncounterIds).toEqual(['old', 'a', 'b']);
    expect(result.party?.map(h => [h.xp, h.level])).toEqual([[50, 2], [180, 2]]);
  });

  it('pays nothing when every win is already settled', () => {
    const result = settleEncounterXpOnFormatChange({
      storedFormat: 'one_evening',
      storedPaidIds: ['a'],
      next: progress('long_lived'),
      party,
      chapterWins: ['a'],
    });
    expect(result.party).toBeUndefined();
    expect(result.paidEncounterIds).toEqual([]);
  });

  it('marks wins so far as settled when switching away from long-lived, without paying', () => {
    const result = settleEncounterXpOnFormatChange({
      storedFormat: 'long_lived',
      storedPaidIds: ['a'],
      next: progress('one_evening'),
      party,
      chapterWins: ['a', 'b'],
    });
    expect(result.party).toBeUndefined();
    expect(result.adventure.xpPaidEncounterIds).toEqual(['a', 'b']);
  });

  it('changes nothing when the stored format already matches', () => {
    const result = settleEncounterXpOnFormatChange({
      storedFormat: 'long_lived',
      storedPaidIds: ['a'],
      next: { ...progress('long_lived'), xpPaidEncounterIds: [] },
      party,
      chapterWins: ['a', 'b'],
    });
    expect(result.party).toBeUndefined();
    expect(result.adventure.xpPaidEncounterIds).toEqual(['a']);
  });
});
