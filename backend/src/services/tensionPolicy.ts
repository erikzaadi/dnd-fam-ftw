import type { ActionAttempt, SessionState, TensionLevel } from '../types.js';
import { isEncounterPaused } from './encounterService.js';

// Deterministic danger level. The narration agent proposes `currentTensionLevel`;
// this policy decides what is saved (see GAME_ENGINE_RULES.md, "Danger level"):
//
//   zug-ma-geddon            always high
//   active encounter         high (a paused encounter, the rest step, is not)
//   encounter ended          medium, whatever the ending
//   opening turn             low or medium
//   otherwise                at most one step up from the last saved level, one step
//                            down after a calm turn, never high 3 turns in a row
//                            (a success counts as calm unless the narrator raised the level)

const LEVELS: TensionLevel[] = ['low', 'medium', 'high'];
const rank = (level: TensionLevel): number => LEVELS.indexOf(level);
const atRank = (value: number): TensionLevel => LEVELS[Math.max(0, Math.min(LEVELS.length - 1, value))];

// High may be saved this many turns in a row outside an encounter.
export const MAX_HIGH_STREAK = 2;

export type TensionPolicyInput = {
  // What the narration agent proposed for this turn.
  proposed: TensionLevel | undefined;
  // Saved levels of earlier turns, oldest first. Empty for the opening turn.
  previousLevels: (TensionLevel | undefined)[];
  // State before and after this turn.
  previousSession: Pick<SessionState, 'encounterState' | 'party'>;
  newState: Pick<SessionState, 'encounterState' | 'party' | 'gameMode'>;
  attempt?: Pick<ActionAttempt, 'actionResult'>;
  isOpening?: boolean;
};

const isFighting = (state: Pick<SessionState, 'encounterState'>): boolean =>
  state.encounterState?.status === 'active' && !isEncounterPaused(state);

const hpMovement = (before: SessionState['party'], after: SessionState['party']): { lost: boolean; healed: boolean } => {
  const hpBefore = new Map(before.map(c => [c.id, c.hp]));
  const deltas = after.flatMap(c => (hpBefore.has(c.id) ? [c.hp - hpBefore.get(c.id)!] : []));
  return { lost: deltas.some(delta => delta < 0), healed: deltas.some(delta => delta > 0) };
};

// A calm turn: a heal, a rest, a success the narrator did not raise the level on, or
// no damage and no new threat. A success that reveals a new danger (the narrator
// raising the level) is not calm: most rolls succeed, so treating every success as
// calm would keep the level low for the whole adventure.
const isCalmTurn = (input: TensionPolicyInput, previous: TensionLevel, proposed: TensionLevel): boolean => {
  const { lost, healed } = hpMovement(input.previousSession.party, input.newState.party);
  if (healed || isEncounterPaused(input.newState)) {
    return true;
  }
  const notRaised = rank(proposed) <= rank(previous);
  if (input.attempt?.actionResult.success) {
    return notRaised;
  }
  return !lost && notRaised;
};

const trailingHighs = (levels: (TensionLevel | undefined)[]): number => {
  let count = 0;
  for (let i = levels.length - 1; i >= 0 && levels[i] === 'high'; i--) {
    count++;
  }
  return count;
};

export const applyTensionPolicy = (input: TensionPolicyInput): TensionLevel => {
  const proposed = input.proposed ?? 'medium';
  if (input.newState.gameMode === 'zug-ma-geddon' || isFighting(input.newState)) {
    return 'high';
  }
  // The encounter ended this turn, whatever the ending (defeated, fled, surrendered).
  if (input.previousSession.encounterState?.status === 'active' && input.newState.encounterState?.status !== 'active') {
    return 'medium';
  }
  const previous = [...input.previousLevels].reverse().find((level): level is TensionLevel => !!level);
  if (input.isOpening || !previous) {
    return proposed === 'high' ? 'medium' : proposed;
  }
  const level = isCalmTurn(input, previous, proposed)
    ? atRank(Math.min(rank(proposed), rank(previous) - 1))
    : atRank(Math.min(rank(proposed), rank(previous) + 1));
  if (level === 'high' && trailingHighs(input.previousLevels) >= MAX_HIGH_STREAK) {
    return 'medium';
  }
  return level;
};
