import { characterRepository } from '../repositories/characterRepository.js';
import { sessionRepository } from '../repositories/sessionRepository.js';
import { turnHistoryRepository } from '../repositories/turnHistoryRepository.js';
import type { AdventureProgress, Character, EncounterState, SessionState, StoryXpAward } from '../types.js';
import { awardPartyXp, isEncounterWon, settleStoryXp } from './heroXpService.js';

// Only long-lived adventures award XP, so encounters won earlier in a chapter would
// never earn anything when the group switches to long-lived partway through. Switching
// to long-lived pays each of those wins the encounter award once. Switching away marks
// every win so far as settled (turns paid them while long-lived), so switching back
// never pays them again. A new chapter starts with an empty list. Riddles solved and
// NPC deals struck this chapter (storyXpAwards) are recorded in every format with a
// paid flag, so switching to long-lived pays the unpaid ones once too.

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
  // Riddle and NPC deal awards paid by this change.
  paidStoryAwards: StoryXpAward[];
};

// Pure: the progress and party after a format change, given the stored format and
// settled list. No change when the stored format already matches.
export const settleEncounterXpOnFormatChange = (params: {
  storedFormat: AdventureProgress['format'];
  storedPaidIds: readonly string[];
  // The stored record of this chapter's riddle and NPC deal awards.
  storedStoryAwards?: readonly StoryXpAward[];
  next: AdventureProgress;
  party: Character[];
  chapterWins: readonly string[];
}): FormatChangeXp => {
  const { storedFormat, storedPaidIds, next, party, chapterWins } = params;
  const storedStoryAwards = [...(params.storedStoryAwards ?? [])];
  const withRecords = (xpPaidEncounterIds: string[], storyXpAwards: StoryXpAward[]): AdventureProgress => {
    const { storyXpAwards: _ignored, ...rest } = next;
    return { ...rest, xpPaidEncounterIds, ...(storyXpAwards.length > 0 && { storyXpAwards }) };
  };
  if (storedFormat === next.format) {
    return { adventure: withRecords([...storedPaidIds], storedStoryAwards), paidEncounterIds: [], paidStoryAwards: [] };
  }
  const paid = new Set(storedPaidIds);
  if (next.format !== 'long_lived') {
    const settled = [...new Set([...storedPaidIds, ...chapterWins])];
    return { adventure: withRecords(settled, storedStoryAwards), paidEncounterIds: [], paidStoryAwards: [] };
  }
  const unpaid = chapterWins.filter(id => !paid.has(id));
  const story = settleStoryXp(storedStoryAwards);
  const adventure = withRecords([...storedPaidIds, ...unpaid], story.awards);
  const paidStoryAwards = storedStoryAwards.filter(award => !award.paid).map(award => ({ ...award, paid: true }));
  if (unpaid.length === 0 && story.pay.length === 0) {
    return { adventure, paidEncounterIds: [], paidStoryAwards };
  }
  return {
    adventure,
    party: awardPartyXp(party, [...unpaid.map(() => 'encounter_end' as const), ...story.pay]),
    paidEncounterIds: unpaid,
    paidStoryAwards,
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
    storedStoryAwards: stored?.arc.storyXpAwards ?? [],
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
