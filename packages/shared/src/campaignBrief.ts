import type { AdventureFormat, EncounterSeed } from './types.js';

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
