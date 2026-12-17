import type { StoryStepId, WizardStory } from './wizardAnswers';
import { draftsToSeeds } from './encounterDrafts';

// The Advanced flow's story steps: what each asks, a short hint and one example (the
// examples follow the Tinkerdale brief in DM_PREP.md).

export type StoryTextField = Exclude<keyof WizardStory, 'places' | 'encounterDrafts' | 'otherNotes'>;

export interface StoryFieldSpec {
  field: StoryTextField;
  label: string;
  hint: string;
  example: string;
}

export interface StoryStepSpec {
  title: string;
  icon: string;
  fields: StoryFieldSpec[];
}

export const PLACES_HINT = 'Key places of the world. A level keeps a place out of reach until the heroes are strong enough.';
export const PLACES_EXAMPLE = 'Willow Market: a busy square. The Mansion, level 3: a creaky house on the hill. Ember Spire, level 7: the dragon\'s roost.';

export const STORY_STEPS: Record<StoryStepId, StoryStepSpec> = {
  world: {
    title: 'The world and its tone',
    icon: '/images/icon_scroll.webp',
    fields: [
      { field: 'world', label: 'The world', hint: 'Where the adventure happens and what makes it special. It joins the idea in the premise.', example: 'The village of Tinkerdale, where the harvest festival is tomorrow.' },
      { field: 'tone', label: 'Tone', hint: 'How it should feel: wonder, danger, humor, and one thing to avoid.', example: 'Keep it silly and cozy: no scary deaths, lots of talking animals.' },
    ],
  },
  villain: {
    title: 'Who stands in the way?',
    icon: '/images/icon_dice.webp',
    fields: [
      { field: 'villain', label: 'Villain', hint: 'A name, what they want, a soft spot, and a habit that gives them away.', example: 'A grumpy dragon who stole every bell in Tinkerdale. Lonely rather than evil, and hums off-key.' },
    ],
  },
  people: {
    title: 'Who else lives here?',
    icon: '/images/icon_magic.webp',
    fields: [
      { field: 'people', label: 'People', hint: 'Two helpers or troublemakers the heroes keep meeting: names, roles and quirks.', example: 'Mira the clockmaker, who knows every bell by its sound. Old Pip the goat, who eats clues.' },
      { field: 'factions', label: 'Factions', hint: 'Two groups with simple goals: one possible ally and one source of trouble.', example: 'The Bell Order wants the bells back. The Rust Rats want to melt them down.' },
    ],
  },
  places: {
    title: 'Where can the heroes go?',
    icon: '/images/icon_dice.webp',
    fields: [],
  },
  clues: {
    title: 'What do the heroes find early and use later?',
    icon: '/images/icon_scroll.webp',
    fields: [
      { field: 'clues', label: 'Clues and payoffs', hint: 'Objects, clues or passwords: where each is found and what later challenge it unlocks.', example: 'The Warden\'s Iron Key, found in the guard tower, unlocks the vault in the final stage.' },
    ],
  },
  secrets: {
    title: 'What is hidden?',
    icon: '/images/icon_scroll.webp',
    fields: [
      { field: 'secrets', label: 'Secrets', hint: 'Hidden truths the story reveals bit by bit.', example: 'The dragon only wanted to be invited to the festival.' },
    ],
  },
  traits: {
    title: 'Where do heroes\' talents come from?',
    icon: '/images/icon_magic.webp',
    fields: [
      { field: 'traitThemes', label: 'Trait themes', hint: 'Where the talents heroes pick at level-ups come from in this world.', example: 'The Bell Order teaches sound magic. Forest spirits bless those who protect the grove.' },
    ],
  },
  encounters: {
    title: 'What challenges wait?',
    icon: '/images/icon_dice.webp',
    fields: [
      { field: 'encounters', label: 'Other challenges', hint: 'Challenges the AI Dungeon Master can shape freely: exploration, social or magical ones.', example: 'A maze of chiming tunnels, a stubborn guard goat, a bell that rings backwards in time.' },
    ],
  },
};

// The story steps in the order the Advanced flow shows them.
export const STORY_STEP_IDS = Object.keys(STORY_STEPS) as StoryStepId[];

export const isStoryStep = (id: string): id is StoryStepId => Object.keys(STORY_STEPS).includes(id);

// A story step counts as answered once any of its boxes has text (or, for places, a named place).
export const storyStepAnswered = (story: WizardStory, id: StoryStepId): boolean => {
  if (id === 'places') {
    return story.places.some(place => place.name.trim() !== '');
  }
  if (id === 'encounters' && draftsToSeeds(story.encounterDrafts).length > 0) {
    return true;
  }
  return STORY_STEPS[id].fields.some(spec => story[spec.field].trim() !== '');
};
