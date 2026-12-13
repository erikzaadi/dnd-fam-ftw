import { describe, expect, it } from 'vitest';
import type { Character, EncounterState } from '../types.js';
import { awardPartyXp, chapterXpAwards, encounterEndedThisTurn, heroesReachingMaxLevel, turnXpAwards, withMaxLevelNarration } from './heroXpService.js';

const encounter = (status: EncounterState['status'], id = 'enc-1'): EncounterState => ({ id, name: 'Ambush', status, enemies: [], areas: [], round: 1 });

const hero = (id: string, xp?: number): Character => ({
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
  ...(xp !== undefined && { xp, level: 1 }),
});

describe('encounterEndedThisTurn', () => {
  it.each(['defeated', 'fled', 'surrendered'] as const)('counts an active encounter that ends %s', status => {
    expect(encounterEndedThisTurn(encounter('active'), encounter(status))).toBe(true);
  });

  it('does not count a sanctuary escape, an encounter still going, an old one or a different one', () => {
    expect(encounterEndedThisTurn(encounter('active'), encounter('resolved'))).toBe(false);
    expect(encounterEndedThisTurn(encounter('active'), encounter('active'))).toBe(false);
    expect(encounterEndedThisTurn(encounter('defeated'), encounter('defeated'))).toBe(false);
    expect(encounterEndedThisTurn(encounter('active'), encounter('defeated', 'enc-2'))).toBe(false);
    expect(encounterEndedThisTurn(undefined, encounter('defeated'))).toBe(false);
  });
});

describe('turnXpAwards', () => {
  const base = { previousEncounter: encounter('active'), nextEncounter: encounter('defeated') };

  it('awards encounter ends and resolved finales in long-lived adventures', () => {
    expect(turnXpAwards({ ...base, format: 'long_lived', resolution: undefined })).toEqual(['encounter_end']);
    expect(turnXpAwards({ ...base, format: 'long_lived', resolution: 'success' })).toEqual(['encounter_end', 'finale_resolved']);
    expect(turnXpAwards({ format: 'long_lived', previousEncounter: undefined, nextEncounter: undefined, resolution: 'setback' })).toEqual(['finale_resolved']);
  });

  it('awards nothing for an early ending', () => {
    expect(turnXpAwards({ format: 'long_lived', previousEncounter: undefined, nextEncounter: undefined, resolution: 'ended_early' })).toEqual([]);
  });

  it('awards nothing in one-evening adventures or without a format', () => {
    expect(turnXpAwards({ ...base, format: 'one_evening', resolution: 'success' })).toEqual([]);
    expect(turnXpAwards({ ...base, format: undefined, resolution: 'success' })).toEqual([]);
  });
});

describe('chapterXpAwards', () => {
  it('awards a completed long-lived chapter only', () => {
    expect(chapterXpAwards('long_lived')).toEqual(['chapter_completed']);
    expect(chapterXpAwards('one_evening')).toEqual([]);
    expect(chapterXpAwards(undefined)).toEqual([]);
  });
});

describe('awardPartyXp', () => {
  it('gives every hero each award and recomputes the level', () => {
    const party = awardPartyXp([hero('pip', 140), hero('zara')], ['encounter_end']);
    expect(party.map(h => [h.id, h.xp, h.level])).toEqual([['pip', 165, 2], ['zara', 25, 1]]);
  });

  it('adds several awards together', () => {
    const [pip] = awardPartyXp([hero('pip', 0)], ['encounter_end', 'finale_resolved', 'chapter_completed']);
    expect(pip).toMatchObject({ xp: 200, level: 2 });
  });

  it('raises max HP and current HP by 2 for a level gained, and leaves stats alone', () => {
    const [pip] = awardPartyXp([{ ...hero('pip', 140), hp: 7 }], ['encounter_end']);
    expect(pip).toMatchObject({ level: 2, max_hp: 12, hp: 9, stats: { might: 1, magic: 1, mischief: 3 } });
  });

  it('applies the HP growth once per level when several levels come at once', () => {
    const [pip] = awardPartyXp([hero('pip', 140)], ['chapter_completed', 'chapter_completed', 'finale_resolved']);
    expect(pip).toMatchObject({ xp: 415, level: 3, max_hp: 14, hp: 14 });
  });

  it('does not raise HP when no level is gained', () => {
    const [pip] = awardPartyXp([hero('pip', 10)], ['encounter_end']);
    expect(pip).toMatchObject({ level: 1, max_hp: 10, hp: 10 });
  });

  it('grows a downed hero\'s max HP without standing them back up', () => {
    const [pip] = awardPartyXp([{ ...hero('pip', 140), hp: 0, status: 'downed' }], ['encounter_end']);
    expect(pip).toMatchObject({ level: 2, max_hp: 12, hp: 0, status: 'downed' });
  });

  it('leaves one-evening heroes unchanged, since they get no awards', () => {
    const party = [hero('pip', 140)];
    const awards = turnXpAwards({ format: 'one_evening', previousEncounter: encounter('active'), nextEncounter: encounter('defeated'), resolution: 'success' });
    expect(awardPartyXp(party, awards)).toBe(party);
  });

  it('returns the same party when there is nothing to award', () => {
    const party = [hero('pip', 10)];
    expect(awardPartyXp(party, [])).toBe(party);
  });

  it('keeps counting XP past level 10', () => {
    const [pip] = awardPartyXp([hero('pip', 4540)], ['chapter_completed']);
    expect(pip).toMatchObject({ xp: 4640, level: 10 });
  });
});

describe('level 10 narration', () => {
  const leveled = (id: string, xp: number): Character => ({ ...hero(id, xp), level: xp >= 4550 ? 10 : 9 });

  it('names heroes who reach level 10 in this award only', () => {
    const before = [leveled('Pip', 4500), leveled('Zara', 4600), leveled('Bo', 4000)];
    const after = awardPartyXp(before, ['finale_resolved']);
    expect(after.map(h => h.level)).toEqual([10, 10, 9]);
    expect(heroesReachingMaxLevel(before, after)).toEqual(['Pip']);
    expect(heroesReachingMaxLevel(after, after)).toEqual([]);
  });

  it('adds one line to the DM narration naming the title', () => {
    expect(withMaxLevelNarration('The baker is free.', ['Pip'])).toBe('The baker is free. Pip has reached level 10 and is now Ten-acious!');
    expect(withMaxLevelNarration('The baker is free.', ['Pip', 'Zara', 'Bo'])).toBe('The baker is free. Pip, Zara and Bo have reached level 10 and are now Ten-acious!');
    expect(withMaxLevelNarration('The baker is free.', [])).toBe('The baker is free.');
  });
});
