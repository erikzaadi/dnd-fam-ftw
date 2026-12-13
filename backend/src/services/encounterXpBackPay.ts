import { characterRepository } from '../repositories/characterRepository.js';
import { sessionRepository } from '../repositories/sessionRepository.js';
import { turnHistoryRepository } from '../repositories/turnHistoryRepository.js';
import type { AdventureProgress, Character, EncounterState, SessionState } from '../types.js';
import { awardPartyXp, isEncounterWon } from './heroXpService.js';

// Only long-lived adventures award XP, so encounters won earlier in a chapter would
// never earn anything when the group switches to long-lived partway through. Switching
// to long-lived pays each of those wins the encounter award once. Switching away marks
// every win so far as settled (turns paid them while long-lived), so switching back
// never pays them again. A new chapter starts with an empty list.

// Encounters won in the current chapter: a win among the adventure's encounters that
// has a turn after the latest chapter start.
export const chapterEncounterWins = (
  encounters: EncounterState[],
  chapterEncounterIds: readonly string[],
): string[] => {
  const inChapter = new Set(chapterEncounterIds);
  return [...new Set(encounters.filter(encounter => isEncounterWon(encounter) && inChapter.has(encounter.id)).map(encounter => encounter.id))];
};

export type FormatChangeXp = {
  adventure: AdventureProgress;
  // Set when heroes were paid: the party after the award.
  party?: Character[];
  paidEncounterIds: string[];
};

// Pure: the progress and party after a format change, given the stored format and
// settled list. No change when the stored format already matches.
export const settleEncounterXpOnFormatChange = (params: {
  storedFormat: AdventureProgress['format'];
  storedPaidIds: readonly string[];
  next: AdventureProgress;
  party: Character[];
  chapterWins: readonly string[];
}): FormatChangeXp => {
  const { storedFormat, storedPaidIds, next, party, chapterWins } = params;
  if (storedFormat === next.format) {
    return { adventure: { ...next, xpPaidEncounterIds: [...storedPaidIds] }, paidEncounterIds: [] };
  }
  const paid = new Set(storedPaidIds);
  if (next.format !== 'long_lived') {
    const settled = [...new Set([...storedPaidIds, ...chapterWins])];
    return { adventure: { ...next, xpPaidEncounterIds: settled }, paidEncounterIds: [] };
  }
  const unpaid = chapterWins.filter(id => !paid.has(id));
  const adventure: AdventureProgress = { ...next, xpPaidEncounterIds: [...storedPaidIds, ...unpaid] };
  if (unpaid.length === 0) {
    return { adventure, paidEncounterIds: [] };
  }
  return {
    adventure,
    party: awardPartyXp(party, unpaid.map(() => 'encounter_end' as const)),
    paidEncounterIds: unpaid,
  };
};

// Runs inside the settings transaction: reads the stored format and settled list there,
// so a repeated request cannot pay twice, and writes the progress and any XP together.
export const writeAdventureFormatChangeSync = (session: SessionState, next: AdventureProgress): FormatChangeXp => {
  const stored = sessionRepository.getAdventureArcSync(session.id);
  const encounters = [...(session.pastEncounters ?? []), ...(session.encounterState ? [session.encounterState] : [])];
  const result = settleEncounterXpOnFormatChange({
    storedFormat: stored?.format ?? next.format,
    storedPaidIds: stored?.arc.xpPaidEncounterIds ?? [],
    next,
    party: session.party,
    chapterWins: chapterEncounterWins(encounters, turnHistoryRepository.getChapterEncounterIdsSync(session.id)),
  });
  sessionRepository.writeAdventureSync(session.id, result.adventure);
  if (result.party) {
    characterRepository.writeProgressSync(session.id, result.party);
  }
  return result;
};
