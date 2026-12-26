import type { ActionAttempt, Session, TurnResult } from '../types';
import type { MomentSfx, SfxEvent } from '../audio/audioTypes';
import { audioManager } from '../audio/audioManager';
import { buildEncounterLookup, getTurnEncounter } from '../lib/encounters';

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

// Once the dice have settled, so the audio manager knows which sting has to finish first.
const afterDice = (play: () => void): void => {
  const wait = outcomeSoundAt - Date.now();
  setTimeout(play, wait > 0 ? wait + 50 : 0);
};

// One huzzah for a batch of level-ups.
export const playLevelUpSfx = (): void => {
  afterDice(() => audioManager.playSfx('level-up'));
};

// The one moment of a turn worth a sound, most important first.
export const findMoment = (session: Session, turn: TurnResult, history: TurnResult[]): MomentSfx | null => {
  if (turn.turnType === 'conclusion') {
    const resolution = session.adventure?.resolution;
    // An adventure ended early was neither won nor lost.
    return resolution === 'success' ? 'adventure-won' : resolution === 'setback' ? 'adventure-lost' : null;
  }
  if (session.gameOver) {
    return 'adventure-lost';
  }
  if (turn.turnType === 'intervention' || turn.turnType === 'sanctuary') {
    return 'rescue';
  }
  const fight = getTurnEncounter(turn, buildEncounterLookup(session.encounterState, session.pastEncounters));
  if (fight?.status === 'defeated') {
    return 'fight-won';
  }
  if (turn.hpChanges?.some(({ change, newHp }) => change < 0 && newHp <= 0)) {
    return 'hero-down';
  }
  if (turn.hpChanges?.some(({ change, newHp }) => newHp > 0 && newHp - change <= 0)) {
    return 'hero-up';
  }
  if (fight?.status === 'active' && !history.some(earlier => earlier.id !== turn.id && earlier.encounterId === fight.id)) {
    return 'fight-start';
  }
  // An item another hero handed over is not new.
  const items = turn.inventoryChanges ?? [];
  if (items.some(item => item.type === 'added' && !items.some(other => other.type === 'removed' && other.itemName === item.itemName))) {
    return 'item-found';
  }
  return null;
};

// For turns as they arrive, never for loaded ones.
export const playMomentSfx = (session: Session | null, turn: TurnResult | null, history: TurnResult[]): void => {
  const moment = session && turn && findMoment(session, turn, history);
  if (moment) {
    // A tick later: a view may start this turn's dice right after this call.
    setTimeout(() => afterDice(() => audioManager.playSfx(moment)), 0);
  }
};
