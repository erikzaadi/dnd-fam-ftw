import { describe, expect, it } from 'vitest';
import type { ActionAttempt, AdventureProgress, Character, EncounterState } from '../types.js';
import { createInitialArc } from './adventureLifecycleService.js';
import { awardPartyXp, awardSupportXp, boonGiverIds, chapterXpAwards, npcDealEvent, recordStoryXp, encounterEndedThisTurn, heroesReachingMaxLevel, levelChanges, recordSupportXpPaid, successfulAidHelperId, turnSupportXpHeroIds, turnXpAwards, withMaxLevelNarration } from './heroXpService.js';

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

describe('levelChanges', () => {
  it('lists each hero who gained a level, with the max HP gained', () => {
    const before = [hero('pip', 40), hero('zara', 10)];
    const after = awardPartyXp(before, ['encounter_end']);
    expect(levelChanges(before, after)).toEqual([{ characterId: 'pip', characterName: 'pip', newLevel: 2, maxHpGain: 2 }]);
  });

  it('is empty when no level was gained, or for a hero new to the party', () => {
    const before = [hero('pip', 10)];
    expect(levelChanges(before, awardPartyXp(before, ['encounter_end']))).toEqual([]);
    expect(levelChanges([], [{ ...hero('pip', 60), level: 2 }])).toEqual([]);
  });

  it('reads a hero saved without a level from their XP', () => {
    const { level: _level, ...old } = hero('pip', 60);
    expect(levelChanges([old], [{ ...hero('pip', 60), level: 2 }])).toEqual([]);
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

describe('support XP', () => {
  const withHp = (id: string, hp: number, extra: Partial<Character> = {}): Character => ({ ...hero(id, 0), hp, ...extra });
  const before = [withHp('pip', 10), withHp('zara', 4)];
  const zaraHealed = [withHp('pip', 10), withHp('zara', 7)];
  const support = (overrides: Partial<Parameters<typeof turnSupportXpHeroIds>[0]> = {}) => turnSupportXpHeroIds({
    format: 'long_lived',
    previousEncounter: encounter('active'),
    actingCharId: 'pip',
    partyBefore: before,
    partyAfter: zaraHealed,
    ...overrides,
  });

  it('pays the hero who heals another hero during an active encounter', () => {
    expect(support()).toEqual(['pip']);
  });

  it('pays for reviving a downed hero', () => {
    const downed = [withHp('pip', 10), withHp('zara', 0, { status: 'downed' })];
    const revived = [withHp('pip', 10), withHp('zara', 2)];
    expect(support({ partyBefore: downed, partyAfter: revived })).toEqual(['pip']);
  });

  it('does not pay for healing yourself', () => {
    const pipHurt = [withHp('pip', 4), withHp('zara', 4)];
    const pipHealed = [withHp('pip', 8), withHp('zara', 4)];
    expect(support({ partyBefore: pipHurt, partyAfter: pipHealed })).toEqual([]);
  });

  it('does not pay for healing a hero at full health', () => {
    const full = [withHp('pip', 10), withHp('zara', 10)];
    expect(support({ partyBefore: full, partyAfter: full })).toEqual([]);
  });

  it('does not pay when another hero only lost HP', () => {
    expect(support({ partyBefore: zaraHealed, partyAfter: before })).toEqual([]);
  });

  it('does not pay outside an active encounter or while a rescue pauses it', () => {
    expect(support({ previousEncounter: undefined })).toEqual([]);
    expect(support({ previousEncounter: encounter('defeated') })).toEqual([]);
    expect(support({ previousEncounter: { ...encounter('active'), pausedTurns: 1 } })).toEqual([]);
  });

  it('does not pay in one-evening adventures or without a format', () => {
    expect(support({ format: 'one_evening' })).toEqual([]);
    expect(support({ format: undefined })).toEqual([]);
  });

  it('pays each hero at most once per encounter', () => {
    const paid = { ...encounter('active'), supportXpPaidHeroIds: ['pip'] };
    expect(support({ previousEncounter: paid })).toEqual([]);
    expect(support({ previousEncounter: paid, actingCharId: 'zara', partyBefore: [withHp('pip', 3), withHp('zara', 4)], partyAfter: [withHp('pip', 6), withHp('zara', 4)] })).toEqual(['zara']);
    expect(support({ previousEncounter: { ...encounter('active', 'enc-2'), supportXpPaidHeroIds: [] } })).toEqual(['pip']);
  });

  it('records the paid hero on the same encounter, also when it ends this turn', () => {
    const previous = { ...encounter('active'), supportXpPaidHeroIds: ['zara'] };
    expect(recordSupportXpPaid(previous, encounter('active'), ['pip'])?.supportXpPaidHeroIds).toEqual(['zara', 'pip']);
    expect(recordSupportXpPaid(previous, encounter('defeated'), ['pip'])?.supportXpPaidHeroIds).toEqual(['zara', 'pip']);
    expect(recordSupportXpPaid(previous, encounter('active', 'enc-2'), ['pip'])?.supportXpPaidHeroIds).toBeUndefined();
    const next = encounter('active');
    expect(recordSupportXpPaid(previous, next, [])).toBe(next);
  });

  it('gives the support award to the paid hero only, with the usual level-up', () => {
    const party = [hero('pip', 140), hero('zara', 0)];
    const after = awardSupportXp(party, ['pip']);
    expect(after.map(h => [h.xp, h.level, h.max_hp])).toEqual([[150, 2, 12], [0, 1, 10]]);
    expect(awardSupportXp(party, [])).toBe(party);
  });
});

describe('support XP for aid', () => {
  const party = [{ ...hero('pip', 0), name: 'Pip' }, { ...hero('zara', 0), name: 'Zara' }];
  const combo = (success: boolean) => ({ success, roll: success ? 15 : 3, statUsed: 'might' as const, helperBonus: 2, helperCharacterName: 'Zara' });
  const aid = (overrides: Partial<Parameters<typeof turnSupportXpHeroIds>[0]> = {}) => turnSupportXpHeroIds({
    format: 'long_lived',
    previousEncounter: encounter('active'),
    actingCharId: 'pip',
    partyBefore: party,
    partyAfter: party,
    actionResult: combo(true),
    comboChoice: true,
    ...overrides,
  });

  it('pays the helper of a combo whose roll succeeds', () => {
    expect(aid()).toEqual(['zara']);
  });

  it('does not pay the helper of a failed roll', () => {
    expect(aid({ actionResult: combo(false) })).toEqual([]);
  });

  it('does not pay an ally a typed action only names', () => {
    expect(aid({ comboChoice: false })).toEqual([]);
  });

  it('does not pay when no helper bonus applied, or the helper is the acting hero', () => {
    expect(aid({ actionResult: { ...combo(true), helperBonus: undefined } })).toEqual([]);
    expect(successfulAidHelperId('zara', party, combo(true))).toBeUndefined();
    expect(successfulAidHelperId('pip', party, { ...combo(true), helperCharacterName: 'Nobody' })).toBeUndefined();
  });

  it('pays the helper once for a healing combo boosted by a support trait, and the healer separately', () => {
    const hurt = [party[0], { ...party[1], hp: 4 }];
    const healed = [party[0], { ...party[1], hp: 9 }];
    // Pip heals Zara while Zara helps: Pip earns for the heal, Zara once for the aid.
    expect(aid({ partyBefore: hurt, partyAfter: healed })).toEqual(['pip', 'zara']);
    // Zara heals Pip with Pip's help: Zara earns for the heal, Pip for the aid, each once.
    const pipHurt = [{ ...party[0], hp: 4 }, party[1]];
    const pipHealed = [{ ...party[0], hp: 9 }, party[1]];
    expect(aid({ actingCharId: 'zara', partyBefore: pipHurt, partyAfter: pipHealed, actionResult: { ...combo(true), helperCharacterName: 'Pip' } })).toEqual(['zara', 'pip']);
  });

  it('applies the same cap, scene and format rules', () => {
    expect(aid({ previousEncounter: { ...encounter('active'), supportXpPaidHeroIds: ['zara'] } })).toEqual([]);
    expect(aid({ previousEncounter: undefined })).toEqual([]);
    expect(aid({ format: 'one_evening' })).toEqual([]);
  });
});

describe('support XP for boons', () => {
  const boon = { id: 'b1', name: 'Blessed', description: '', kind: 'buff' as const, statBonuses: { might: 1 }, remainingUses: 1, givenByCharacterId: 'zara', givenInEncounterId: 'enc-1' };
  const withBuffs = (buffs: NonNullable<Character['buffs']>) => [{ ...hero('pip', 0), name: 'Pip', buffs }, { ...hero('zara', 0), name: 'Zara' }];
  const roll = (statUsed: 'might' | 'magic' | 'none') => ({ success: false, roll: 4, statUsed });
  const boons = (overrides: Partial<Parameters<typeof turnSupportXpHeroIds>[0]> = {}) => turnSupportXpHeroIds({
    format: 'long_lived',
    previousEncounter: encounter('active'),
    actingCharId: 'pip',
    partyBefore: withBuffs([boon]),
    partyAfter: withBuffs([]),
    actionResult: roll('might'),
    ...overrides,
  });

  it('pays the giver when the buffed hero uses the boon on a roll, success or not', () => {
    expect(boons()).toEqual(['zara']);
  });

  it('does not pay for a boon that never helps a roll before it expires', () => {
    expect(boons({ actionResult: roll('magic') })).toEqual([]);
    expect(boons({ actionResult: roll('none') })).toEqual([]);
    expect(boons({ actionResult: undefined })).toEqual([]);
  });

  it('does not pay for a self-buff, a curse or a boon with no giver', () => {
    expect(boonGiverIds('pip', 'enc-1', withBuffs([{ ...boon, givenByCharacterId: 'pip' }]), roll('might'))).toEqual([]);
    expect(boonGiverIds('pip', 'enc-1', withBuffs([{ ...boon, kind: 'curse' }]), roll('might'))).toEqual([]);
    expect(boonGiverIds('pip', 'enc-1', withBuffs([{ ...boon, givenByCharacterId: undefined }]), roll('might'))).toEqual([]);
  });

  it('does not pay for a boon given outside this encounter, even if used during one', () => {
    expect(boons({ partyBefore: withBuffs([{ ...boon, givenInEncounterId: undefined }]) })).toEqual([]);
    expect(boons({ partyBefore: withBuffs([{ ...boon, givenInEncounterId: 'enc-0' }]) })).toEqual([]);
  });

  it('applies the same cap, scene and format rules', () => {
    expect(boons({ previousEncounter: { ...encounter('active'), supportXpPaidHeroIds: ['zara'] } })).toEqual([]);
    expect(boons({ previousEncounter: { ...encounter('active'), pausedTurns: 1 } })).toEqual([]);
    expect(boons({ format: 'one_evening' })).toEqual([]);
  });
});

describe('story XP for riddles and NPC deals', () => {
  const chapter = (format: 'long_lived' | 'one_evening', storyXpAwards?: AdventureProgress['storyXpAwards']): AdventureProgress => ({
    ...createInitialArc(), format, status: 'active', ...(storyXpAwards && { storyXpAwards }),
  });

  it('pays a solved riddle once in a long-lived chapter, and never the same riddle again', () => {
    const first = recordStoryXp(chapter('long_lived'), [{ kind: 'riddle_solved', key: 'r1' }]);
    expect(first.awards).toEqual(['riddle_solved']);
    expect(first.progress.storyXpAwards).toEqual([{ kind: 'riddle_solved', key: 'r1', paid: true }]);
    const again = recordStoryXp(first.progress, [{ kind: 'riddle_solved', key: 'r1' }]);
    expect(again.awards).toEqual([]);
    expect(again.progress).toBe(first.progress);
  });

  it('records a win unpaid in a one-evening chapter, for a later switch to long-lived', () => {
    const result = recordStoryXp(chapter('one_evening'), [{ kind: 'riddle_solved', key: 'r1' }]);
    expect(result.awards).toEqual([]);
    expect(result.progress.storyXpAwards).toEqual([{ kind: 'riddle_solved', key: 'r1', paid: false }]);
  });

  it('pays one deal per NPC per chapter, whatever the spelling of the name', () => {
    const first = recordStoryXp(chapter('long_lived'), [{ kind: 'npc_deal', key: 'Old Mags' }]);
    expect(first.awards).toEqual(['npc_deal']);
    expect(recordStoryXp(first.progress, [{ kind: 'npc_deal', key: '  old   MAGS ' }]).awards).toEqual([]);
    expect(recordStoryXp(first.progress, [{ kind: 'npc_deal', key: 'Tobin' }]).awards).toEqual(['npc_deal']);
  });

  it('pays at most 3 riddle or deal awards per chapter', () => {
    const three = recordStoryXp(chapter('long_lived'), [
      { kind: 'riddle_solved', key: 'r1' },
      { kind: 'npc_deal', key: 'Old Mags' },
      { kind: 'riddle_solved', key: 'r2' },
    ]);
    expect(three.awards).toHaveLength(3);
    const fourth = recordStoryXp(three.progress, [{ kind: 'riddle_solved', key: 'r3' }]);
    expect(fourth.awards).toEqual([]);
    expect(fourth.progress.storyXpAwards).toHaveLength(3);
  });

  it('pays every hero 15 XP for each award', () => {
    expect(awardPartyXp([hero('pip', 0), hero('zara', 40)], ['riddle_solved']).map(h => [h.xp, h.level])).toEqual([[15, 1], [55, 2]]);
  });
});

describe('npcDealEvent', () => {
  const item = (id: string, name: string) => ({ id, name, description: name, statBonuses: {} });
  const holding = (...items: ReturnType<typeof item>[]): Character => ({ ...hero('pip'), name: 'Pip', inventory: items });
  const lantern = item('i-lantern', 'Brass Lantern');
  const map = item('i-map', 'Smuggler Map');
  const trade = {
    suggestedInventoryRemove: { characterName: 'Pip', itemName: 'Brass Lantern', toNpcName: 'Old Mags' },
    suggestedInventoryAdd: { name: 'Smuggler Map', description: 'A map', statBonuses: {}, fromNpcName: 'Old Mags' },
  };
  const rolled = (success: boolean): ActionAttempt['actionResult'] => ({ roll: success ? 15 : 3, success, statUsed: 'mischief' });
  const deal = (overrides: Partial<Parameters<typeof npcDealEvent>[0]> = {}) => npcDealEvent({
    partyBefore: [holding(lantern)],
    partyAfter: [holding(map)],
    turnResult: trade,
    actionResult: rolled(true),
    ...overrides,
  });

  it('marks a deal when items changed hands both ways with a named NPC and the roll succeeded', () => {
    expect(deal()).toEqual({ kind: 'npc_deal', key: 'old mags' });
    expect(deal({ actionResult: { ...rolled(false), statUsed: 'none' } })).toEqual({ kind: 'npc_deal', key: 'old mags' });
  });

  it('marks no deal for a failed roll', () => {
    expect(deal({ actionResult: rolled(false) })).toBeUndefined();
  });

  it('marks no deal when no item actually changed hands', () => {
    expect(deal({ partyAfter: [holding(lantern)] })).toBeUndefined();
    expect(deal({ partyAfter: [holding()] })).toBeUndefined();
    expect(deal({ partyBefore: [holding()], partyAfter: [holding(map)] })).toBeUndefined();
  });

  it('marks no deal without a named NPC, for two different NPCs, or for a hero', () => {
    expect(deal({ turnResult: { ...trade, suggestedInventoryRemove: { characterName: 'Pip', itemName: 'Brass Lantern' }, suggestedInventoryAdd: { ...trade.suggestedInventoryAdd, fromNpcName: null } } })).toBeUndefined();
    expect(deal({ turnResult: { ...trade, suggestedInventoryAdd: { ...trade.suggestedInventoryAdd, fromNpcName: 'Tobin' } } })).toBeUndefined();
    expect(deal({ turnResult: { suggestedInventoryRemove: { ...trade.suggestedInventoryRemove, toNpcName: 'Pip' }, suggestedInventoryAdd: { ...trade.suggestedInventoryAdd, fromNpcName: 'Pip' } } })).toBeUndefined();
  });

  it('marks no deal for a one-sided gift or the same item coming back', () => {
    expect(deal({ turnResult: { suggestedInventoryRemove: null, suggestedInventoryAdd: trade.suggestedInventoryAdd } })).toBeUndefined();
    const sameName = item('i-lantern-2', 'Brass Lantern');
    expect(deal({
      partyAfter: [holding(sameName)],
      turnResult: { ...trade, suggestedInventoryAdd: { ...trade.suggestedInventoryAdd, name: 'Brass Lantern' } },
    })).toBeUndefined();
  });

  it('accepts the NPC named on one side only', () => {
    expect(deal({ turnResult: { ...trade, suggestedInventoryAdd: { ...trade.suggestedInventoryAdd, fromNpcName: undefined } } })).toEqual({ kind: 'npc_deal', key: 'old mags' });
  });
});
