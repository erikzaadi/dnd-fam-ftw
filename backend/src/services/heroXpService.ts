import { MAX_HERO_LEVEL, MAX_HP_PER_LEVEL, MAX_LEVEL_TITLE, MAX_STORY_XP_AWARDS_PER_CHAPTER, MIN_HERO_LEVEL, XP_AWARDS, levelForXp, type PartyXpAwardKind, type StoryXpAwardKind } from '@dnd-fam-ftw/shared';
import type { ActionAttempt, AdventureFormat, AdventureProgress, AdventureResolution, Character, EncounterState, LevelChange, StoryXpAward, TurnResult } from '../types.js';

// Hero XP awards. Deterministic and only from committed state: never inferred from
// narration. Only long-lived adventures award XP. Callers apply the award to the state
// they commit, so it lands in the same transaction as the turn or chapter.

const ENCOUNTER_END_STATUSES: ReadonlySet<EncounterState['status']> = new Set(['defeated', 'fled', 'surrendered']);

// A won encounter: defeated, fled or surrendered. A sanctuary escape is not a win.
export const isEncounterWon = (encounter: EncounterState): boolean => ENCOUNTER_END_STATUSES.has(encounter.status);

// An encounter that was active before the turn and ended in a victory this turn. A
// sanctuary escape ('resolved') is not a victory and earns nothing.
export const encounterEndedThisTurn = (previous: EncounterState | undefined, next: EncounterState | undefined): boolean =>
  previous?.status === 'active' && !!next && next.id === previous.id && ENCOUNTER_END_STATUSES.has(next.status);

export const turnXpAwards = (params: {
  format: AdventureFormat | undefined;
  previousEncounter: EncounterState | undefined;
  nextEncounter: EncounterState | undefined;
  // The chapter resolution this turn committed, if any. An early ending is not a finale.
  resolution: AdventureResolution | undefined;
}): PartyXpAwardKind[] => {
  if (params.format !== 'long_lived') {
    return [];
  }
  const awards: PartyXpAwardKind[] = [];
  if (encounterEndedThisTurn(params.previousEncounter, params.nextEncounter)) {
    awards.push('encounter_end');
  }
  if (params.resolution === 'success' || params.resolution === 'setback') {
    awards.push('finale_resolved');
  }
  return awards;
};

// A non-combat win this turn: a riddle the server checked as solved (key: riddle id) or
// a deal struck with an NPC (key: the NPC's name).
export type StoryXpEvent = { kind: StoryXpAwardKind; key: string };

const storyKey = (key: string): string => key.trim().toLowerCase().replace(/\s+/g, ' ');

const sameItem = (a: string, b: string): boolean => {
  const left = storyKey(a);
  const right = storyKey(b);
  return !!left && !!right && (left.includes(right) || right.includes(left));
};

// A deal struck with a named NPC. The narration claiming a deal is not enough: the turn
// must really have moved items both ways (a hero lost the item given away and gained a
// different item in return), both sides must name the same NPC, who is not a hero, and
// any roll for it must have succeeded.
export const npcDealEvent = (params: {
  partyBefore: readonly Character[];
  partyAfter: readonly Character[];
  turnResult: Pick<TurnResult, 'suggestedInventoryAdd' | 'suggestedInventoryRemove'>;
  actionResult: ActionAttempt['actionResult'];
}): StoryXpEvent | undefined => {
  const { partyBefore, partyAfter, turnResult, actionResult } = params;
  if (actionResult.statUsed !== 'none' && !actionResult.success) {
    return undefined;
  }
  const given = turnResult.suggestedInventoryRemove;
  const received = turnResult.suggestedInventoryAdd;
  if (!given || !received) {
    return undefined;
  }
  const npc = storyKey(given.toNpcName ?? received.fromNpcName ?? '');
  if (!npc || npc !== storyKey(received.fromNpcName ?? given.toNpcName ?? '') || partyBefore.some(hero => storyKey(hero.name) === npc)) {
    return undefined;
  }
  const idsBefore = new Set(partyBefore.flatMap(hero => hero.inventory.map(item => item.id)));
  const idsAfter = new Set(partyAfter.flatMap(hero => hero.inventory.map(item => item.id)));
  const lost = partyBefore.flatMap(hero => hero.inventory).filter(item => !idsAfter.has(item.id) && sameItem(item.name, given.itemName));
  const gained = partyAfter.flatMap(hero => hero.inventory).filter(item => !idsBefore.has(item.id) && sameItem(item.name, received.name));
  // The same item leaving and coming back is a hand-over between heroes, not a deal.
  const exchanged = lost.some(item => gained.some(other => !sameItem(item.name, other.name)));
  return exchanged ? { kind: 'npc_deal', key: npc } : undefined;
};

// Records the turn's story wins on the chapter and returns the awards to pay now. Each
// riddle pays once, each NPC one deal per chapter, and the chapter pays at most
// MAX_STORY_XP_AWARDS_PER_CHAPTER in all. Wins are recorded in every format, so
// switching to long-lived later pays them once; only long-lived pays at once.
export const recordStoryXp = (
  progress: AdventureProgress,
  events: readonly StoryXpEvent[],
): { progress: AdventureProgress; awards: PartyXpAwardKind[] } => {
  const recorded: StoryXpAward[] = [...(progress.storyXpAwards ?? [])];
  const paid = progress.format === 'long_lived';
  const awards: PartyXpAwardKind[] = [];
  for (const event of events) {
    const key = storyKey(event.key);
    if (!key || recorded.length >= MAX_STORY_XP_AWARDS_PER_CHAPTER || recorded.some(award => award.kind === event.kind && award.key === key)) {
      continue;
    }
    recorded.push({ kind: event.kind, key, paid });
    if (paid) {
      awards.push(event.kind);
    }
  }
  if (recorded.length === (progress.storyXpAwards?.length ?? 0)) {
    return { progress, awards: [] };
  }
  return { progress: { ...progress, storyXpAwards: recorded }, awards };
};

// Switching to long-lived pays every story win recorded this chapter that is not paid yet.
export const settleStoryXp = (awards: readonly StoryXpAward[]): { awards: StoryXpAward[]; pay: PartyXpAwardKind[] } => ({
  awards: awards.map(award => ({ ...award, paid: true })),
  pay: awards.filter(award => !award.paid).map(award => award.kind),
});

export const chapterXpAwards = (completedChapterFormat: AdventureFormat | undefined): PartyXpAwardKind[] =>
  completedChapterFormat === 'long_lived' ? ['chapter_completed'] : [];

// Adds XP to one hero; level follows XP. Each level gained raises max HP by
// MAX_HP_PER_LEVEL, and a hero still standing gains the same current HP. Stats never
// change on a level-up.
const addXp = (hero: Character, gained: number): Character => {
  const previousXp = Math.max(0, Math.floor(hero.xp ?? 0));
  const xp = previousXp + gained;
  const level = levelForXp(xp);
  const previousLevel = Math.max(MIN_HERO_LEVEL, Math.floor(hero.level ?? levelForXp(previousXp)));
  const hpGain = MAX_HP_PER_LEVEL * Math.max(0, level - previousLevel);
  if (hpGain === 0) {
    return { ...hero, xp, level };
  }
  return {
    ...hero,
    xp,
    level,
    max_hp: hero.max_hp + hpGain,
    hp: hero.status === 'downed' ? hero.hp : hero.hp + hpGain,
  };
};

// Every hero in the party gets each award.
export const awardPartyXp = (party: Character[], awards: PartyXpAwardKind[]): Character[] => {
  const gained = awards.reduce((total, kind) => total + XP_AWARDS[kind], 0);
  if (gained === 0) {
    return party;
  }
  return party.map(hero => addXp(hero, gained));
};

// The support award goes only to the heroes named, once each.
export const awardSupportXp = (party: Character[], heroIds: readonly string[]): Character[] => {
  if (heroIds.length === 0) {
    return party;
  }
  const paid = new Set(heroIds);
  return party.map(hero => (paid.has(hero.id) ? addXp(hero, XP_AWARDS.support) : hero));
};

// Support XP: a hero who helps another hero during an encounter earns the support award,
// at most once per encounter. Only a real scene counts: an encounter active before the
// turn and not paused by a rescue (its rest steps are not a fight), so heroes cannot
// heal or buff each other between fights for XP.
export const supportXpScene = (format: AdventureFormat | undefined, encounter: EncounterState | undefined): encounter is EncounterState =>
  format === 'long_lived' && encounter?.status === 'active' && !(encounter.pausedTurns && encounter.pausedTurns > 0);

// True when the acting hero restored real HP to another hero this turn: a heal, a
// healing item or a revive. Healing yourself, or a hero already at full health, never counts.
export const healedAnotherHero = (actingCharId: string, before: Character[], after: Character[]): boolean =>
  before.some(hero => {
    if (hero.id === actingCharId) {
      return false;
    }
    const healed = after.find(candidate => candidate.id === hero.id);
    return !!healed && healed.hp > hero.hp;
  });

// The helper of a combo whose roll succeeded: the ally named on the action result, never
// the acting hero. A failed roll pays nothing. A helper's combo support trait (extra
// healing or damage) is part of the same helper action, so it earns nothing more.
export const successfulAidHelperId = (
  actingCharId: string,
  party: Character[],
  actionResult: ActionAttempt['actionResult'] | undefined,
): string | undefined => {
  if (!actionResult?.success || actionResult.statUsed === 'none' || !actionResult.helperBonus || !actionResult.helperCharacterName) {
    return undefined;
  }
  const wanted = actionResult.helperCharacterName.trim().toLowerCase();
  const helper = party.find(hero => hero.name.trim().toLowerCase() === wanted);
  return helper && helper.id !== actingCharId ? helper.id : undefined;
};

// The heroes whose boon helped the acting hero's roll this turn: a buff another hero
// gave during this same encounter, with a bonus to the stat the roll used. A buff that
// expires unused, a curse, a self-buff or a buff given between fights pays nothing.
export const boonGiverIds = (
  actingCharId: string,
  encounterId: string,
  party: Character[],
  actionResult: ActionAttempt['actionResult'] | undefined,
): string[] => {
  const stat = actionResult?.statUsed;
  const actor = party.find(hero => hero.id === actingCharId);
  if (!stat || stat === 'none' || !actor?.buffs?.length) {
    return [];
  }
  return actor.buffs
    .filter(buff => buff.kind !== 'curse'
      && buff.givenInEncounterId === encounterId
      && !!buff.givenByCharacterId
      && buff.givenByCharacterId !== actingCharId
      && (buff.statBonuses?.[stat] ?? 0) > 0)
    .map(buff => buff.givenByCharacterId as string)
    .filter(id => party.some(hero => hero.id === id));
};

// The heroes who earn the support award on this turn, each at most once: the acting
// hero when they healed another hero, the helper of a successful combo, and the giver
// of a boon that helped the roll. Only in a real scene, and never a hero already paid
// in this encounter.
export const turnSupportXpHeroIds = (params: {
  format: AdventureFormat | undefined;
  previousEncounter: EncounterState | undefined;
  actingCharId: string;
  partyBefore: Character[];
  partyAfter: Character[];
  actionResult?: ActionAttempt['actionResult'];
  // The action was a suggested combo choice. Typed text gives a helper bonus to any ally it
  // names, including the one being healed or blessed, so only a combo choice counts as aid.
  comboChoice?: boolean;
}): string[] => {
  const { format, previousEncounter, actingCharId, partyBefore, partyAfter, actionResult, comboChoice } = params;
  if (!supportXpScene(format, previousEncounter)) {
    return [];
  }
  const earned = new Set<string>();
  if (healedAnotherHero(actingCharId, partyBefore, partyAfter)) {
    earned.add(actingCharId);
  }
  const helperId = comboChoice ? successfulAidHelperId(actingCharId, partyBefore, actionResult) : undefined;
  if (helperId) {
    earned.add(helperId);
  }
  for (const giverId of boonGiverIds(actingCharId, previousEncounter.id, partyBefore, actionResult)) {
    earned.add(giverId);
  }
  const paid = new Set(previousEncounter.supportXpPaidHeroIds ?? []);
  return [...earned].filter(id => !paid.has(id));
};

// Records the paid heroes on the encounter, so the cap survives a reload. Only the same
// encounter carries the record; an encounter that ended still keeps it.
export const recordSupportXpPaid = (
  previous: EncounterState | undefined,
  next: EncounterState | undefined,
  heroIds: readonly string[],
): EncounterState | undefined => {
  if (heroIds.length === 0 || !previous || !next || next.id !== previous.id) {
    return next;
  }
  return {
    ...next,
    supportXpPaidHeroIds: [...new Set([...(previous.supportXpPaidHeroIds ?? []), ...(next.supportXpPaidHeroIds ?? []), ...heroIds])],
  };
};

// Heroes whose level went up between two versions of the party, with the max HP gained.
export const levelChanges = (before: Character[], after: Character[]): LevelChange[] => {
  const previous = new Map(before.map(hero => [hero.id, hero]));
  return after.flatMap(hero => {
    const old = previous.get(hero.id);
    const oldLevel = old ? Math.floor(old.level ?? levelForXp(Math.max(0, old.xp ?? 0))) : null;
    const newLevel = Math.floor(hero.level ?? MIN_HERO_LEVEL);
    if (!old || oldLevel === null || newLevel <= oldLevel) {
      return [];
    }
    return [{ characterId: hero.id, characterName: hero.name, newLevel, maxHpGain: Math.max(0, hero.max_hp - old.max_hp) }];
  });
};

// Names of heroes who were below the max level before an award and reached it after.
export const heroesReachingMaxLevel = (before: Character[], after: Character[]): string[] => {
  const previousLevel = new Map(before.map(hero => [hero.id, hero.level ?? 1]));
  return after
    .filter(hero => (hero.level ?? 1) >= MAX_HERO_LEVEL && (previousLevel.get(hero.id) ?? 1) < MAX_HERO_LEVEL)
    .map(hero => hero.name);
};

// The DM's narration names each hero who just reached the max level and its title.
export const withMaxLevelNarration = (narration: string, names: string[]): string => {
  if (names.length === 0) {
    return narration;
  }
  const who = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  const line = `${who} ${names.length === 1 ? 'has' : 'have'} reached level ${MAX_HERO_LEVEL} and ${names.length === 1 ? 'is' : 'are'} now ${MAX_LEVEL_TITLE}!`;
  return narration.trim() ? `${narration.trimEnd()} ${line}` : line;
};
