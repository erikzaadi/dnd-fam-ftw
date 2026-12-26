import type { ActionAttempt, Session, TurnResult } from '../types';
import type { SfxEvent } from '../audio/audioTypes';
import { audioManager } from '../audio/audioManager';

// What the music hears of a turn; audioManager.setScene decides when the mood changes.
// Views decide when to apply it; the SSE transport (useSessionEvents) only delivers events.
export const applySessionMusic = (session: Session | null | undefined, turn?: TurnResult | null): void => {
  audioManager.setScene({
    inFight: session?.encounterState?.status === 'active',
    ending: turn?.turnType === 'conclusion',
    ...(turn && { turn: { id: turn.id, tension: turn.currentTensionLevel } }),
  });
};

const DICE_SETTLE_MS = 600;
let outcomeSoundAt = 0;

type Roll = ActionAttempt['actionResult'];

// Beating the target by this much earns the fanfare; most successes get the small sound.
const BIG_SUCCESS_MARGIN = 5;

const rollOutcomeSfx = (roll: Roll): SfxEvent => {
  if (roll.roll === 20) {
    return 'roll-20';
  }
  if (!roll.success) {
    return roll.roll === 1 ? 'natural-1' : 'failed-roll';
  }
  const total = roll.roll + (roll.statBonus ?? 0) + (roll.itemBonus ?? 0) + (roll.helperBonus ?? 0)
    + (roll.choiceItemBonus ?? 0) + (roll.characterBonus ?? 0) + (roll.buffBonus ?? 0);
  return total - (roll.difficultyTarget ?? total) >= BIG_SUCCESS_MARGIN ? 'success-roll' : 'success-small';
};

// Dice sound, then the outcome sting once the dice settle.
export const playRollSfx = (roll: Roll): void => {
  audioManager.playSfx('dice-roll');
  outcomeSoundAt = Date.now() + DICE_SETTLE_MS;
  setTimeout(() => audioManager.playSfx(rollOutcomeSfx(roll)), DICE_SETTLE_MS);
};

// One huzzah for a batch of level-ups. Waits for the dice to settle, so the audio
// manager knows whether a natural 20's sound has to finish first.
export const playLevelUpSfx = (): void => {
  const wait = outcomeSoundAt - Date.now();
  setTimeout(() => audioManager.playSfx('level-up'), wait > 0 ? wait + 50 : 0);
};
