import { readStorage, writeStorage } from '../lib/storage';
import { answersToBrief, briefToAnswers } from '@dnd-fam-ftw/shared';
import { AI_HERO_ROLES, GENERATED_PARTY_DEFAULT, GENERATED_PARTY_MAX, GENERATED_PARTY_MAX_AI, GENERATED_PARTY_MIN, TEXT_LIMITS, isAiHero } from '@dnd-fam-ftw/shared';
import type { AiHeroRole } from '@dnd-fam-ftw/shared';
import type { AdventureDmPrepResponse, CampaignPlace, CampaignTemplate, GeneratedHero } from '@dnd-fam-ftw/shared';
import { draftsToSeeds, readEncounterDrafts } from './encounterDrafts';
import type { EncounterDraft } from './encounterDrafts';
import type { AdventureFormat, Difficulty, GameMode } from '../types';

// The campaign wizard's answers live in the browser (per realm) until the adventure is
// created, so a reload picks up where the player left off. Nothing is drafted on the server.

// 'template' starts from a saved campaign template (#159): one step, the picker.
export type WizardFlow = 'apprentice' | 'advanced' | 'template';

export type StoryStepId = 'world' | 'villain' | 'people' | 'places' | 'clues' | 'secrets' | 'traits' | 'encounters';

export type WizardStepId = 'idea' | 'difficulty' | 'pacing' | 'length' | 'heroes' | 'basics' | StoryStepId | 'review' | 'template';

export const FLOW_STEPS: Record<WizardFlow, Array<{ id: WizardStepId; label: string }>> = {
  apprentice: [
    { id: 'idea', label: 'Idea' },
    { id: 'difficulty', label: 'Difficulty' },
    { id: 'pacing', label: 'Pacing' },
    { id: 'length', label: 'Length' },
    { id: 'heroes', label: 'Heroes' },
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
  template: [
    { id: 'template', label: 'Template' },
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
  // Review step: text no step has a place for, kept as written.
  otherNotes: string;
}

const STORY_TEXT_FIELDS = ['world', 'tone', 'villain', 'people', 'factions', 'clues', 'secrets', 'traitThemes', 'encounters', 'otherNotes'] as const;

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
  otherNotes: '',
});

// Apprentice only: make the heroes on Assemble Heroes, or have a party rolled now.
export interface WizardHeroes {
  generate: boolean;
  size: number;
  // The rolled party as previewed: these are the heroes created. `size` family heroes,
  // plus at most one AI hero (#376) the family chose to add.
  party: GeneratedHero[];
}

// The role of the AI hero added to the rolled party, or null without one.
export const wizardAiRole = (heroes: WizardHeroes): AiHeroRole | null =>
  heroes.party.find(hero => isAiHero(hero))?.aiRole ?? null;

export const defaultWizardHeroes = (): WizardHeroes => ({ generate: false, size: GENERATED_PARTY_DEFAULT, party: [] });

// The heroes the adventure starts with: the rolled party, when the family asked for one.
export const generatedParty = (answers: WizardAnswers): GeneratedHero[] =>
  answers.flow === 'apprentice' && answers.heroes.generate ? answers.heroes.party : [];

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
  heroes: WizardHeroes;
  // Editing an existing adventure's DM Prep: the idea is its world description, which the
  // brief's premise does not repeat. Never stored.
  editing?: boolean;
  // The template picked on the template step.
  templateId?: string;
  // "Modify before creating": the Advanced steps filled in from this template. As with
  // editing, the premise was read back into the world answer and is not repeated.
  fromTemplate?: { id: string; name: string };
}

export interface CreateSessionBody {
  worldDescription?: string;
  difficulty?: Difficulty;
  gameMode?: GameMode;
  adventureFormat: AdventureFormat;
  dmPrep?: string;
  templateId?: string;
}

// POST /campaign-templates: what "Save as template" on the review step sends.
export interface TemplateBody {
  name: string;
  description: string;
  worldDescription?: string;
  difficulty: Difficulty;
  gameMode: GameMode;
  dmPrep: string;
}

const DIFFICULTIES: Difficulty[] = ['easy', 'normal', 'hard'];
const GAME_MODES: GameMode[] = ['cinematic', 'balanced', 'fast', 'zug-ma-geddon'];
const FORMATS: AdventureFormat[] = ['one_evening', 'long_lived'];
const FLOWS: WizardFlow[] = ['apprentice', 'advanced', 'template'];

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
  heroes: defaultWizardHeroes(),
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

const readStat = (value: unknown): number =>
  typeof value === 'number' && Number.isInteger(value) ? Math.min(Math.max(value, 1), 5) : 1;

const readHero = (value: unknown): GeneratedHero | null => {
  if (!value || typeof value !== 'object') {
    return null;
  }
  const hero = value as Record<string, unknown>;
  const stats = (hero.stats && typeof hero.stats === 'object' ? hero.stats : {}) as Record<string, unknown>;
  const name = text(hero.name).trim();
  const heroClass = text(hero.class).trim();
  const species = text(hero.species).trim();
  if (!name || !heroClass || !species) {
    return null;
  }
  const aiRole = AI_HERO_ROLES.find(role => role === hero.aiRole);
  return {
    name,
    class: heroClass,
    species,
    quirk: text(hero.quirk),
    stats: { might: readStat(stats.might), magic: readStat(stats.magic), mischief: readStat(stats.mischief) },
    ...(hero.playedBy === 'ai' && aiRole ? { playedBy: 'ai' as const, aiRole } : {}),
  };
};

const readHeroes = (value: unknown): WizardHeroes => {
  const heroes = defaultWizardHeroes();
  if (!value || typeof value !== 'object') {
    return heroes;
  }
  const stored = value as Record<string, unknown>;
  const size = typeof stored.size === 'number' && Number.isInteger(stored.size) ? stored.size : heroes.size;
  heroes.generate = stored.generate === true;
  heroes.size = Math.min(Math.max(size, GENERATED_PARTY_MIN), GENERATED_PARTY_MAX);
  const party = Array.isArray(stored.party)
    ? stored.party.map(readHero).filter((hero): hero is GeneratedHero => hero !== null)
    : [];
  const family = party.filter(hero => !isAiHero(hero)).slice(0, GENERATED_PARTY_MAX);
  // An AI hero joins only a party that has a family hero.
  const ai = family.length > 0 ? party.filter(hero => isAiHero(hero)).slice(0, GENERATED_PARTY_MAX_AI) : [];
  heroes.party = [...family, ...ai];
  return heroes;
};

const readFromTemplate = (value: unknown): Pick<WizardAnswers, 'fromTemplate'> => {
  if (!value || typeof value !== 'object') {
    return {};
  }
  const stored = value as Record<string, unknown>;
  const id = text(stored.id);
  return id ? { fromTemplate: { id, name: text(stored.name) } } : {};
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
    heroes: readHeroes(stored.heroes),
    ...(text(stored.templateId) ? { templateId: text(stored.templateId) } : {}),
    ...readFromTemplate(stored.fromTemplate),
  };
};

// The idea that opens the brief's premise: none when editing or modifying a template, where
// the premise was read back whole into the world answer.
export const briefIdea = (answers: WizardAnswers): string => answers.editing || answers.fromTemplate ? '' : answers.idea;

// The DM Prep brief the Advanced story steps add up to ('' when they are all empty).
export const wizardBrief = (answers: WizardAnswers): string => {
  const { encounterDrafts, ...story } = answers.story;
  return answersToBrief({ idea: briefIdea(answers), ...story, seeds: draftsToSeeds(encounterDrafts) });
};

// An adventure's DM Prep text as story answers, to edit in the Advanced steps.
export const storyFromBrief = (text: string): WizardStory => {
  const read = briefToAnswers(text);
  const story = emptyWizardStory();
  for (const field of STORY_TEXT_FIELDS) {
    story[field] = read[field] ?? '';
  }
  story.places = (read.places ?? []).map(place => ({ name: place.name, description: place.description ?? '', minLevel: place.minLevel ?? null }));
  story.encounterDrafts = readEncounterDrafts(read.seeds ?? []);
  return story;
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
  // As saved: the server copies the template.
  if (answers.flow === 'template') {
    return { adventureFormat: 'long_lived', ...(answers.templateId ? { templateId: answers.templateId } : {}) };
  }
  const base = {
    worldDescription: answers.idea.trim(),
    difficulty: answers.difficulty,
    gameMode: answers.gameMode,
  };
  if (answers.flow === 'apprentice') {
    return { ...base, adventureFormat: answers.length };
  }
  const dmPrep = wizardDmPrep(answers).trim();
  if (answers.fromTemplate) {
    // The DM Prep is always sent, even empty, so the template's own is never used instead;
    // the template only lends its seed pictures.
    return { ...base, adventureFormat: 'long_lived', dmPrep, templateId: answers.fromTemplate.id };
  }
  return { ...base, adventureFormat: 'long_lived', ...(dmPrep ? { dmPrep } : {}) };
};

// The Advanced steps opened on an existing adventure: its settings and its DM Prep read
// back into the story answers, starting at Basics.
export const answersForEdit = (adventure: AdventureDmPrepResponse, defaultGameMode: GameMode): WizardAnswers => ({
  ...defaultWizardAnswers(defaultGameMode),
  flow: 'advanced',
  step: 0,
  idea: adventure.worldDescription ?? '',
  difficulty: pick(adventure.difficulty, DIFFICULTIES, 'normal'),
  gameMode: pick(adventure.gameMode, GAME_MODES, defaultGameMode),
  length: adventure.adventureFormat,
  story: storyFromBrief(adventure.dmPrep),
  editing: true,
});


const firstLine = (text: string): string => text.trim().split('\n')[0]?.trim() ?? '';

// A template's suggested name: the villain's name (up to the first comma or full stop),
// else the idea's first line, else a plain fallback.
export const templateName = (answers: WizardAnswers): string => {
  const villain = answers.story.villain.trim().split(/[,.;:\n]/)[0]?.trim() ?? '';
  const name = villain || firstLine(answers.idea);
  return name.slice(0, TEXT_LIMITS.templateName).trim() || 'My campaign';
};

// Exactly what the review step shows: its DM Prep (seeds included), idea and settings.
export const templateBody = (answers: WizardAnswers, name: string): TemplateBody => {
  const idea = answers.idea.trim();
  return {
    name: name.trim().slice(0, TEXT_LIMITS.templateName),
    description: firstLine(idea).slice(0, TEXT_LIMITS.templateDescription),
    ...(idea ? { worldDescription: idea } : {}),
    difficulty: answers.difficulty,
    gameMode: answers.gameMode,
    dmPrep: wizardDmPrep(answers).trim(),
  };
};

// "Modify before creating": the template's settings and DM Prep read into the Advanced
// steps, starting at Basics. What was typed in other flows is replaced.
export const answersFromTemplate = (template: CampaignTemplate, current: WizardAnswers): WizardAnswers => ({
  ...current,
  flow: 'advanced',
  step: 0,
  idea: template.worldDescription ?? '',
  difficulty: pick(template.difficulty, DIFFICULTIES, 'normal'),
  gameMode: pick(template.gameMode, GAME_MODES, current.gameMode),
  story: storyFromBrief(template.dmPrep),
  dmPrep: '',
  dmPrepEdited: false,
  templateId: template.id,
  fromTemplate: { id: template.id, name: template.name },
});
