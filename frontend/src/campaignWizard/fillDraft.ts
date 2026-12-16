import { campaignAnswersToSections, CAMPAIGN_BRIEF_SECTIONS, MAX_HERO_LEVEL, MIN_HERO_LEVEL } from '@dnd-fam-ftw/shared';
import type {
  CampaignBriefPart,
  CampaignBriefSection,
  CampaignPlace,
  DraftCampaignBriefRequest,
  DraftCampaignBriefResult,
} from '@dnd-fam-ftw/shared';
import { draftsToSeeds, isBlankDraft, MAX_ENCOUNTERS, seedToDraft } from './encounterDrafts';
import type { StoryStepId, WizardAnswers, WizardStory } from './wizardAnswers';

// "Fill this in for me": asks POST /dm-prep/draft for the parts of the brief behind the
// empty story fields, then fills only fields that are still empty. Nothing the player
// wrote is ever replaced.

type FillTextField = Exclude<keyof WizardStory, 'places' | 'encounterDrafts'>;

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
  const sections = campaignAnswersToSections({ idea: answers.idea, ...story, seeds });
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

const LABEL_RE = new RegExp(`^(${CAMPAIGN_BRIEF_SECTIONS.map(label => label.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')).join('|')}):`, 'gm');

// The reply's brief, one text per section.
export const splitDraftedBrief = (brief: string): Partial<Record<CampaignBriefSection, string>> => {
  const matches = [...brief.matchAll(LABEL_RE)];
  const sections: Partial<Record<CampaignBriefSection, string>> = {};
  matches.forEach((match, index) => {
    const end = index + 1 < matches.length ? matches[index + 1].index : brief.length;
    const text = brief.slice(match.index + match[0].length, end).trim();
    const label = match[1] as CampaignBriefSection;
    if (text && sections[label] === undefined) {
      sections[label] = text;
    }
  });
  return sections;
};

const GATE_RE = /\(\s*(?:level|lvl)\s*(\d+)\s*(?:\+|and up|or higher)?\s*\)/i;

const placeFromLine = (line: string): CampaignPlace | null => {
  let text = line.replace(/^\s*(?:[-*\u2022]|\d+[.)])\s*/, '').replace(/\*\*/g, '').trim();
  if (!text) {
    return null;
  }
  let minLevel: number | null = null;
  const gate = GATE_RE.exec(text);
  if (gate) {
    const level = Number(gate[1]);
    minLevel = level > MIN_HERO_LEVEL && level <= MAX_HERO_LEVEL ? level : null;
    text = `${text.slice(0, gate.index)}${text.slice(gate.index + gate[0].length)}`.replace(/\s+([:,])/g, '$1').trim();
  }
  const split = /:\s+|\s+[-\u2013\u2014]\s+/.exec(text);
  const name = (split ? text.slice(0, split.index) : text).trim();
  const description = split ? text.slice(split.index + split[0].length).trim() : '';
  return name ? { name, description, minLevel } : null;
};

// A LOCATIONS section as wizard places: one per line, with its "(level N+)" gate.
export const parsePlaces = (text: string): CampaignPlace[] =>
  text.split('\n').map(placeFromLine).filter((place): place is CampaignPlace => place !== null);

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
  const sections = splitDraftedBrief(result.brief);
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
