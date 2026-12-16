import { readStorage, writeStorage } from '../lib/storage';
import { answersToBrief } from '@dnd-fam-ftw/shared';
import type { CampaignPlace } from '@dnd-fam-ftw/shared';
import { draftsToSeeds, readEncounterDrafts } from './encounterDrafts';
import type { EncounterDraft } from './encounterDrafts';
import type { AdventureFormat, Difficulty, GameMode } from '../types';

// The campaign wizard's answers live in the browser (per realm) until the adventure is
// created, so a reload picks up where the player left off. Nothing is drafted on the server.

export type WizardFlow = 'apprentice' | 'advanced';

export type StoryStepId = 'world' | 'villain' | 'people' | 'places' | 'clues' | 'secrets' | 'traits' | 'encounters';

export type WizardStepId = 'idea' | 'difficulty' | 'pacing' | 'length' | 'basics' | StoryStepId | 'review';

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
    { id: 'world', label: 'World and tone' },
    { id: 'villain', label: 'Villain' },
    { id: 'people', label: 'People and factions' },
    { id: 'places', label: 'Places' },
    { id: 'clues', label: 'Clues and payoffs' },
    { id: 'secrets', label: 'Secrets' },
    { id: 'traits', label: 'Trait themes' },
    { id: 'encounters', label: 'Encounters' },
    { id: 'review', label: 'Review' },
  ],
};

// The Advanced flow's story answers (the idea lives on WizardAnswers itself).
export interface WizardStory {
  world: string;
  tone: string;
  villain: string;
  people: string;
  factions: string;
  places: CampaignPlace[];
  clues: string;
  secrets: string;
  traitThemes: string;
  // Other challenges, as prose (the ENCOUNTERS section).
  encounters: string;
  // The encounter builder's encounters (the ENCOUNTER_SEEDS block).
  encounterDrafts: EncounterDraft[];
}

const STORY_TEXT_FIELDS = ['world', 'tone', 'villain', 'people', 'factions', 'clues', 'secrets', 'traitThemes', 'encounters'] as const;

export const emptyWizardStory = (): WizardStory => ({
  world: '',
  tone: '',
  villain: '',
  people: '',
  factions: '',
  places: [],
  clues: '',
  secrets: '',
  traitThemes: '',
  encounters: '',
  encounterDrafts: [],
});

export interface WizardAnswers {
  flow: WizardFlow;
  // Index into FLOW_STEPS[flow]; -1 is the screen where the player picks a flow.
  step: number;
  idea: string;
  difficulty: Difficulty;
  gameMode: GameMode;
  // Apprentice only: Advanced adventures are always long-lived.
  length: AdventureFormat;
  // Advanced only: the story steps' answers.
  story: WizardStory;
  // Advanced only: the player's own DM Prep text, used once they edit the review box.
  dmPrep: string;
  // Advanced only: true once the player edits the review box. Until then the box shows the
  // brief built from the story answers.
  dmPrepEdited: boolean;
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
  story: emptyWizardStory(),
  dmPrep: '',
  dmPrepEdited: false,
});

const pick = <T extends string>(value: unknown, allowed: T[], fallback: T): T =>
  allowed.includes(value as T) ? value as T : fallback;

const text = (value: unknown): string => typeof value === 'string' ? value : '';

const readPlace = (value: unknown): CampaignPlace | null => {
  if (!value || typeof value !== 'object') {
    return null;
  }
  const place = value as Record<string, unknown>;
  const minLevel = typeof place.minLevel === 'number' && Number.isInteger(place.minLevel) ? place.minLevel : null;
  return { name: text(place.name), description: text(place.description), minLevel };
};

// Answers stored before the story steps existed have no story: it starts empty.
const readStory = (value: unknown): WizardStory => {
  const story = emptyWizardStory();
  if (!value || typeof value !== 'object') {
    return story;
  }
  const stored = value as Record<string, unknown>;
  for (const field of STORY_TEXT_FIELDS) {
    story[field] = text(stored[field]);
  }
  story.places = Array.isArray(stored.places)
    ? stored.places.map(readPlace).filter((place): place is CampaignPlace => place !== null)
    : [];
  story.encounterDrafts = readEncounterDrafts(stored.encounterDrafts);
  return story;
};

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
    story: readStory(stored.story),
    dmPrep: text(stored.dmPrep),
    // Answers stored before the flag existed held only text the player wrote.
    dmPrepEdited: typeof stored.dmPrepEdited === 'boolean' ? stored.dmPrepEdited : text(stored.dmPrep).trim() !== '',
  };
};

// The DM Prep brief the Advanced story steps add up to ('' when they are all empty).
export const wizardBrief = (answers: WizardAnswers): string => {
  const { encounterDrafts, ...story } = answers.story;
  return answersToBrief({ idea: answers.idea, ...story, seeds: draftsToSeeds(encounterDrafts) });
};

// What the review box shows and what is sent: the player's edit, or else the built brief.
export const wizardDmPrep = (answers: WizardAnswers): string =>
  answers.dmPrepEdited ? answers.dmPrep : wizardBrief(answers);

export const saveWizardAnswers = (realm: string, answers: WizardAnswers): void => {
  writeStorage(wizardStorageKey(realm), JSON.stringify(answers));
};

export const clearWizardAnswers = (realm: string): void => {
  writeStorage(wizardStorageKey(realm), null);
};

// Apprentice keeps the chosen length and sends no DM Prep (the AI writes the brief in the
// background). Advanced always starts long-lived and sends its DM Prep (when there is any).
export const createSessionBody = (answers: WizardAnswers): CreateSessionBody => {
  const base = {
    worldDescription: answers.idea.trim(),
    difficulty: answers.difficulty,
    gameMode: answers.gameMode,
  };
  if (answers.flow === 'apprentice') {
    return { ...base, adventureFormat: answers.length };
  }
  const dmPrep = wizardDmPrep(answers).trim();
  return { ...base, adventureFormat: 'long_lived', ...(dmPrep ? { dmPrep } : {}) };
};
