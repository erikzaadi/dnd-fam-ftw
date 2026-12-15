import { readStorage, writeStorage } from '../lib/storage';
import type { AdventureFormat, Difficulty, GameMode } from '../types';

// The campaign wizard's answers live in the browser (per realm) until the adventure is
// created, so a reload picks up where the player left off. Nothing is drafted on the server.

export type WizardFlow = 'apprentice' | 'advanced';

export type WizardStepId = 'idea' | 'difficulty' | 'pacing' | 'length' | 'basics' | 'review';

export const FLOW_STEPS: Record<WizardFlow, Array<{ id: WizardStepId; label: string }>> = {
  apprentice: [
    { id: 'idea', label: 'Idea' },
    { id: 'difficulty', label: 'Difficulty' },
    { id: 'pacing', label: 'Pacing' },
    { id: 'length', label: 'Length' },
    { id: 'review', label: 'Review' },
  ],
  advanced: [
    { id: 'basics', label: 'Basics' },
    { id: 'review', label: 'Review' },
  ],
};

export interface WizardAnswers {
  flow: WizardFlow;
  // Index into FLOW_STEPS[flow]; -1 is the screen where the player picks a flow.
  step: number;
  idea: string;
  difficulty: Difficulty;
  gameMode: GameMode;
  // Apprentice only: Advanced adventures are always long-lived.
  length: AdventureFormat;
  // Advanced only: the secret campaign plan in the DM_PREP.md format.
  dmPrep: string;
}

export interface CreateSessionBody {
  worldDescription: string;
  difficulty: Difficulty;
  gameMode: GameMode;
  adventureFormat: AdventureFormat;
  dmPrep?: string;
}

const DIFFICULTIES: Difficulty[] = ['easy', 'normal', 'hard'];
const GAME_MODES: GameMode[] = ['cinematic', 'balanced', 'fast', 'zug-ma-geddon'];
const FORMATS: AdventureFormat[] = ['one_evening', 'long_lived'];
const FLOWS: WizardFlow[] = ['apprentice', 'advanced'];

export const wizardStorageKey = (realm: string) => `campaign_wizard_answers:${realm}`;

export const defaultWizardAnswers = (gameMode: GameMode): WizardAnswers => ({
  flow: 'apprentice',
  step: -1,
  idea: '',
  difficulty: 'normal',
  gameMode,
  length: 'one_evening',
  dmPrep: '',
});

const pick = <T extends string>(value: unknown, allowed: T[], fallback: T): T =>
  allowed.includes(value as T) ? value as T : fallback;

const text = (value: unknown): string => typeof value === 'string' ? value : '';

// Stored answers are read field by field, so an older or damaged entry falls back to defaults.
export const loadWizardAnswers = (realm: string, defaultGameMode: GameMode): WizardAnswers => {
  const defaults = defaultWizardAnswers(defaultGameMode);
  const raw = readStorage(wizardStorageKey(realm));
  if (!raw) {
    return defaults;
  }
  let stored: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') {
      return defaults;
    }
    stored = parsed as Record<string, unknown>;
  } catch {
    return defaults;
  }
  const flow = pick(stored.flow, FLOWS, defaults.flow);
  const step = typeof stored.step === 'number' && Number.isInteger(stored.step) ? stored.step : -1;
  return {
    flow,
    step: Math.min(Math.max(step, -1), FLOW_STEPS[flow].length - 1),
    idea: text(stored.idea),
    difficulty: pick(stored.difficulty, DIFFICULTIES, defaults.difficulty),
    gameMode: pick(stored.gameMode, GAME_MODES, defaults.gameMode),
    length: pick(stored.length, FORMATS, defaults.length),
    dmPrep: text(stored.dmPrep),
  };
};

export const saveWizardAnswers = (realm: string, answers: WizardAnswers): void => {
  writeStorage(wizardStorageKey(realm), JSON.stringify(answers));
};

export const clearWizardAnswers = (realm: string): void => {
  writeStorage(wizardStorageKey(realm), null);
};

// Apprentice keeps the chosen length and sends no DM Prep (the AI writes the brief in the
// background). Advanced always starts long-lived and sends the brief the player wrote.
export const createSessionBody = (answers: WizardAnswers): CreateSessionBody => {
  const base = {
    worldDescription: answers.idea.trim(),
    difficulty: answers.difficulty,
    gameMode: answers.gameMode,
  };
  if (answers.flow === 'apprentice') {
    return { ...base, adventureFormat: answers.length };
  }
  const dmPrep = answers.dmPrep.trim();
  return { ...base, adventureFormat: 'long_lived', ...(dmPrep ? { dmPrep } : {}) };
};
