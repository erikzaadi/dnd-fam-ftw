import { XP_AWARDS, levelForXp, type XpAwardKind } from '@dnd-fam-ftw/shared';
import type { AdventureFormat, AdventureResolution, Character, EncounterState } from '../types.js';

// Hero XP awards. Deterministic and only from committed state: never inferred from
// narration. Only long-lived adventures award XP. Callers apply the award to the state
// they commit, so it lands in the same transaction as the turn or chapter.

const ENCOUNTER_END_STATUSES: ReadonlySet<EncounterState['status']> = new Set(['defeated', 'fled', 'surrendered']);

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
}): XpAwardKind[] => {
  if (params.format !== 'long_lived') {
    return [];
  }
  const awards: XpAwardKind[] = [];
  if (encounterEndedThisTurn(params.previousEncounter, params.nextEncounter)) {
    awards.push('encounter_end');
  }
  if (params.resolution === 'success' || params.resolution === 'setback') {
    awards.push('finale_resolved');
  }
  return awards;
};

export const chapterXpAwards = (completedChapterFormat: AdventureFormat | undefined): XpAwardKind[] =>
  completedChapterFormat === 'long_lived' ? ['chapter_completed'] : [];

// Every hero in the party gets each award; level follows XP.
export const awardPartyXp = (party: Character[], awards: XpAwardKind[]): Character[] => {
  const gained = awards.reduce((total, kind) => total + XP_AWARDS[kind], 0);
  if (gained === 0) {
    return party;
  }
  return party.map(hero => {
    const xp = Math.max(0, Math.floor(hero.xp ?? 0)) + gained;
    return { ...hero, xp, level: levelForXp(xp) };
  });
};
