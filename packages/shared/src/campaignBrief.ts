import { MAX_HERO_LEVEL, MIN_HERO_LEVEL } from './heroProgression.js';
import type { AdventureFormat, EncounterSeed, EncounterStage } from './types.js';

// What an encounter seed may hold (DM_PREP.md, Encounter seeds): the backend parser and the
// wizard's encounter builder both read these lists.
export const ENEMY_ROLES = ['minion', 'standard', 'elite', 'boss', 'hazard'] as const satisfies readonly EncounterSeed['enemies'][number]['role'][];
export const ENCOUNTER_STAGES = ['early', 'mid', 'climax'] as const satisfies readonly EncounterStage[];
export const MAX_ENCOUNTER_SEEDS = 4;

// The prose sections of a DM Prep campaign brief, in DM_PREP.md order. TRAIT THEMES
// belongs to long-lived briefs, the TONIGHT'S lines to one-evening briefs.
export const CAMPAIGN_BRIEF_SECTIONS = [
  'PREMISE',
  'TONE',
  'VILLAIN',
  'RECURRING NPCS',
  'FACTIONS',
  'LOCATIONS',
  'SETUP/PAYOFF',
  'SECRETS',
  'ENCOUNTERS',
  'TREASURE',
  'TRAIT THEMES',
  'STAGES',
  'DM NOTE',
  "TONIGHT'S OBJECTIVE",
  "TONIGHT'S PAYOFF",
] as const;

export type CampaignBriefSection = typeof CAMPAIGN_BRIEF_SECTIONS[number];

// A part of a brief a draft can be limited to: a prose section or the encounter seeds.
export type CampaignBriefPart = CampaignBriefSection | 'ENCOUNTER_SEEDS';

// POST /dm-prep/draft: draft a brief around what the player already wrote.
export interface DraftCampaignBriefRequest {
  worldDescription?: string;
  displayName?: string;
  difficulty?: string;
  gameMode?: string;
  adventureFormat?: AdventureFormat;
  // The player's text per section. Kept word for word; empty sections are filled.
  answers?: Partial<Record<CampaignBriefSection, string>>;
  // Encounter seeds the player wrote. Kept as written; the draft adds seeds after them.
  seeds?: EncounterSeed[];
  // Only these parts: the reply holds just them.
  only?: CampaignBriefPart[];
}

export interface DraftCampaignBriefResult {
  // The prose brief, without the seed block.
  brief: string;
  // The player's seeds first, then the drafted ones; null when the reply has no seeds.
  seeds: EncounterSeed[] | null;
}

// GET /session/:id/dm-prep: an adventure's DM Prep and settings, for the campaign wizard
// to edit. The text holds the prose and the stored seeds as the ENCOUNTER_SEEDS: block.
export interface AdventureDmPrepResponse {
  revision: number;
  dmPrep: string;
  // A finished adventure's DM Prep can be read but no longer changed.
  finished: boolean;
  displayName: string;
  worldDescription?: string;
  difficulty: string;
  gameMode?: string;
  adventureFormat: AdventureFormat;
}

// A place in the campaign wizard. A level keeps it closed until the party reaches it,
// written in the brief as the "(level N+)" gate that locationGates.ts reads.
export interface CampaignPlace {
  name: string;
  description?: string;
  minLevel?: number | null;
}

// What the campaign wizard's Advanced story steps ask for. All optional.
export interface CampaignStoryAnswers {
  idea?: string;
  world?: string;
  tone?: string;
  villain?: string;
  people?: string;
  factions?: string;
  places?: CampaignPlace[];
  clues?: string;
  secrets?: string;
  traitThemes?: string;
  encounters?: string;
  // Encounter seeds, written as the ENCOUNTER_SEEDS: block after the prose sections.
  seeds?: EncounterSeed[];
  // Text the steps have no place for, written after the prose sections as it is.
  otherNotes?: string;
}

const clean = (text: string | undefined): string => (text ?? '').trim();

const placeLine = (place: CampaignPlace): string | null => {
  const name = clean(place.name);
  if (!name) {
    return null;
  }
  const level = place.minLevel;
  const gate = typeof level === 'number' && Number.isInteger(level) && level >= MIN_HERO_LEVEL && level <= MAX_HERO_LEVEL
    ? ` (level ${level}+)`
    : '';
  const description = clean(place.description);
  return `- ${name}${gate}${description ? `: ${description}` : ''}`;
};

// The player's answers per brief section, text kept as written (trimmed). The idea becomes
// the premise only next to at least one story answer: an idea alone is no plan, so the brief
// stays empty and the AI writes the whole plan, as for an adventure without DM Prep.
export const campaignAnswersToSections = (answers: CampaignStoryAnswers): Partial<Record<CampaignBriefSection, string>> => {
  const places = (answers.places ?? []).map(placeLine).filter((line): line is string => line !== null);
  const story: Partial<Record<CampaignBriefSection, string>> = {
    'TONE': clean(answers.tone),
    'VILLAIN': clean(answers.villain),
    'RECURRING NPCS': clean(answers.people),
    'FACTIONS': clean(answers.factions),
    'LOCATIONS': places.join('\n'),
    'SETUP/PAYOFF': clean(answers.clues),
    'SECRETS': clean(answers.secrets),
    'ENCOUNTERS': clean(answers.encounters),
    'TRAIT THEMES': clean(answers.traitThemes),
  };
  const premise = [clean(answers.idea), clean(answers.world)].filter(Boolean).join(' ');
  const sections: Partial<Record<CampaignBriefSection, string>> = {};
  const hasStory = Object.values(story).some(Boolean) || clean(answers.world) !== '' || (answers.seeds?.length ?? 0) > 0;
  if (hasStory && premise) {
    sections['PREMISE'] = premise;
  }
  for (const [label, text] of Object.entries(story) as Array<[CampaignBriefSection, string]>) {
    if (text) {
      sections[label] = text;
    }
  }
  return sections;
};

// Sections as DM Prep text in DM_PREP.md order, empty ones left out. A section that runs
// over several lines or is a list (like LOCATIONS) starts on the line after its label.
export const campaignBriefFromSections = (sections: Partial<Record<CampaignBriefSection, string>>): string =>
  CAMPAIGN_BRIEF_SECTIONS
    .map(label => {
      const text = clean(sections[label]);
      if (!text) {
        return null;
      }
      return text.includes('\n') || text.startsWith('- ') ? `${label}:\n${text}` : `${label}: ${text}`;
    })
    .filter((part): part is string => part !== null)
    .join('\n\n');

// The Advanced wizard's answers as a DM Prep brief ('' when there is nothing to plan), with
// any encounter seeds as the trailing ENCOUNTER_SEEDS: block.
export const answersToBrief = (answers: CampaignStoryAnswers): string => {
  const prose = [campaignBriefFromSections(campaignAnswersToSections(answers)), clean(answers.otherNotes)].filter(Boolean).join('\n\n');
  const seeds = answers.seeds ?? [];
  if (seeds.length === 0) {
    return prose;
  }
  const block = `ENCOUNTER_SEEDS:\n${JSON.stringify(seeds, null, 2)}`;
  return prose ? `${prose}\n\n${block}` : block;
};
