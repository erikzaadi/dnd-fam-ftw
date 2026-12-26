import type { Session, TurnResult } from '../types';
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

// Dice sound, then the outcome sting once the dice settle.
export const playRollSfx = (roll: { roll: number; success: boolean }): void => {
  audioManager.playSfx('dice-roll');
  outcomeSoundAt = Date.now() + DICE_SETTLE_MS;
  setTimeout(() => {
    if (roll.roll === 20) {
      audioManager.playSfx('roll-20');
    } else if (roll.success) {
      audioManager.playSfx('success-roll');
    } else {
      audioManager.playSfx('failed-roll');
    }
  }, DICE_SETTLE_MS);
};

// One huzzah for a batch of level-ups. Waits for the dice to settle, so the audio
// manager knows whether a natural 20's sound has to finish first.
export const playLevelUpSfx = (): void => {
  const wait = outcomeSoundAt - Date.now();
  setTimeout(() => audioManager.playSfx('level-up'), wait > 0 ? wait + 50 : 0);
};
