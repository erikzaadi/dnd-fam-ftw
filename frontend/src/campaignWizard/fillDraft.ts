import { campaignAnswersToSections, parsePlaces, splitBriefSections } from '@dnd-fam-ftw/shared';
import type {
  CampaignBriefPart,
  CampaignBriefSection,
  DraftCampaignBriefRequest,
  DraftCampaignBriefResult,
} from '@dnd-fam-ftw/shared';
import { draftsToSeeds, isBlankDraft, MAX_ENCOUNTERS, seedToDraft } from './encounterDrafts';
import { briefIdea } from './wizardAnswers';
import type { StoryStepId, WizardAnswers, WizardStory } from './wizardAnswers';

// "Fill this in for me": asks POST /dm-prep/draft for the parts of the brief behind the
// empty story fields, then fills only fields that are still empty. Nothing the player
// wrote is ever replaced.

type FillTextField = Exclude<keyof WizardStory, 'places' | 'encounterDrafts' | 'otherNotes'>;

// Which story field each prose section fills.
const SECTION_FIELDS: Partial<Record<CampaignBriefSection, FillTextField>> = {
  'PREMISE': 'world',
  'TONE': 'tone',
  'VILLAIN': 'villain',
  'RECURRING NPCS': 'people',
  'FACTIONS': 'factions',
  'SETUP/PAYOFF': 'clues',
  'SECRETS': 'secrets',
  'ENCOUNTERS': 'encounters',
  'TRAIT THEMES': 'traitThemes',
};

export const STEP_PARTS: Record<StoryStepId, CampaignBriefPart[]> = {
  world: ['PREMISE', 'TONE'],
  villain: ['VILLAIN'],
  people: ['RECURRING NPCS', 'FACTIONS'],
  places: ['LOCATIONS'],
  clues: ['SETUP/PAYOFF'],
  secrets: ['SECRETS'],
  traits: ['TRAIT THEMES'],
  encounters: ['ENCOUNTERS', 'ENCOUNTER_SEEDS'],
};

const filledEncounters = (story: WizardStory): number => story.encounterDrafts.filter(draft => !isBlankDraft(draft)).length;

const isEmptyPart = (story: WizardStory, part: CampaignBriefPart): boolean => {
  if (part === 'LOCATIONS') {
    return story.places.every(place => !place.name.trim());
  }
  if (part === 'ENCOUNTER_SEEDS') {
    return filledEncounters(story) < MAX_ENCOUNTERS;
  }
  const field = SECTION_FIELDS[part];
  return field !== undefined && !story[field].trim();
};

// The parts behind these steps that still have room for a draft.
export const missingParts = (story: WizardStory, steps: readonly StoryStepId[]): CampaignBriefPart[] =>
  steps.flatMap(step => STEP_PARTS[step]).filter(part => isEmptyPart(story, part));

// Drafts are always long-lived: only the Advanced flow has story steps.
export const draftRequest = (answers: WizardAnswers, only: CampaignBriefPart[]): DraftCampaignBriefRequest => {
  const { encounterDrafts, ...story } = answers.story;
  const seeds = draftsToSeeds(encounterDrafts);
  const sections = campaignAnswersToSections({ idea: briefIdea(answers), ...story, seeds });
  if (!story.world.trim()) {
    // The idea alone is not a premise to keep: let the draft write one around it.
    delete sections['PREMISE'];
  }
  const idea = answers.idea.trim();
  return {
    ...(idea ? { worldDescription: idea } : {}),
    difficulty: answers.difficulty,
    gameMode: answers.gameMode,
    adventureFormat: 'long_lived',
    answers: sections,
    ...(seeds.length > 0 ? { seeds } : {}),
    only,
  };
};

// The drafted premise as the world answer: the idea already opens the premise.
const worldFromPremise = (premise: string, idea: string): string => {
  const start = idea.trim();
  if (start && premise.toLowerCase().startsWith(start.toLowerCase())) {
    return premise.slice(start.length).replace(/^[\s.,:;!-]+/, '').trim();
  }
  return premise;
};

// The story with the draft's text in the asked-for parts that are still empty. Run it on
// the current answers when the reply arrives, so text typed while waiting is kept.
export const applyDraft = (
  story: WizardStory,
  idea: string,
  result: DraftCampaignBriefResult,
  only: readonly CampaignBriefPart[],
): WizardStory => {
  const sections = splitBriefSections(result.brief);
  const next: WizardStory = { ...story };
  for (const part of only) {
    if (!isEmptyPart(story, part)) {
      continue;
    }
    if (part === 'LOCATIONS') {
      const places = parsePlaces(sections['LOCATIONS'] ?? '');
      if (places.length > 0) {
        next.places = places;
      }
      continue;
    }
    if (part === 'ENCOUNTER_SEEDS') {
      const kept = story.encounterDrafts.filter(draft => !isBlankDraft(draft));
      const names = new Set(kept.map(draft => draft.name.trim().toLowerCase()));
      const added = (result.seeds ?? []).filter(seed => !names.has(seed.name.trim().toLowerCase())).map(seedToDraft);
      if (added.length > 0) {
        next.encounterDrafts = [...kept, ...added].slice(0, MAX_ENCOUNTERS);
      }
      continue;
    }
    const field = SECTION_FIELDS[part];
    const text = sections[part];
    if (field && text) {
      next[field] = part === 'PREMISE' ? worldFromPremise(text, idea) : text;
    }
  }
  return next;
};

// True when the draft added anything.
export const storyChanged = (before: WizardStory, after: WizardStory): boolean =>
  JSON.stringify(before) !== JSON.stringify(after);
