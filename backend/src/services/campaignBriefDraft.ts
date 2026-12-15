import { CAMPAIGN_BRIEF_SECTIONS, type CampaignBriefPart, type CampaignBriefSection } from '@dnd-fam-ftw/shared';
import { MAX_SEEDS } from '../lib/encounterSeeds.js';
import type { EncounterSeed } from '../types.js';

// Drafting a campaign brief around what a player already wrote: the model writes only the
// sections they left empty, and their own text is put back word for word afterwards, so
// it never depends on the model copying it faithfully.

// How each section label may be written at the start of a line ("**Villain:**", "## TONE:").
const LABEL_PATTERNS: Record<CampaignBriefSection, string> = {
  'PREMISE': 'PREMISE',
  'TONE': 'TONE',
  'VILLAIN': 'VILLAIN',
  'RECURRING NPCS': 'RECURRING NPCS?',
  'FACTIONS': 'FACTIONS',
  'LOCATIONS': 'LOCATIONS',
  'SETUP/PAYOFF': 'SETUP\\s*/\\s*PAYOFF',
  'SECRETS': 'SECRETS',
  'ENCOUNTERS': 'ENCOUNTERS',
  'TREASURE': 'TREASURE',
  'TRAIT THEMES': 'TRAIT THEMES',
  'STAGES': 'STAGES',
  'DM NOTE': 'DM NOTES?',
  "TONIGHT'S OBJECTIVE": "TONIGHT'?S OBJECTIVE",
  "TONIGHT'S PAYOFF": "TONIGHT'?S PAYOFF",
};

const ANY_LABEL_RE = new RegExp(`^[\\s*_#>-]*(${Object.values(LABEL_PATTERNS).join('|')})[\\s*_]*:[\\s*_]*`, 'gim');

const sectionOf = (label: string): CampaignBriefSection | undefined =>
  CAMPAIGN_BRIEF_SECTIONS.find(section => new RegExp(`^${LABEL_PATTERNS[section]}$`, 'i').test(label.trim()));

// The text of each labelled section in a brief; text before the first label is dropped.
export const splitBriefSections = (brief: string): Partial<Record<CampaignBriefSection, string>> => {
  const matches = [...brief.matchAll(ANY_LABEL_RE)];
  const sections: Partial<Record<CampaignBriefSection, string>> = {};
  matches.forEach((match, index) => {
    const section = sectionOf(match[1]);
    const end = index + 1 < matches.length ? matches[index + 1].index : brief.length;
    const text = brief.slice(match.index + match[0].length, end).trim();
    if (section && text && sections[section] === undefined) {
      sections[section] = text;
    }
  });
  return sections;
};

// A player's answer as it goes into the brief: trimmed, without a repeated label.
const answerText = (section: CampaignBriefSection, answer: string): string =>
  answer.trim().replace(new RegExp(`^[\\s*_#>-]*${LABEL_PATTERNS[section]}[\\s*_]*:\\s*`, 'i'), '').trim();

export const givenAnswers = (answers: Partial<Record<CampaignBriefSection, string>> | undefined): Partial<Record<CampaignBriefSection, string>> => {
  const given: Partial<Record<CampaignBriefSection, string>> = {};
  for (const section of CAMPAIGN_BRIEF_SECTIONS) {
    const text = answerText(section, answers?.[section] ?? '');
    if (text) {
      given[section] = text;
    }
  }
  return given;
};

export const wantsPart = (only: readonly CampaignBriefPart[] | undefined, part: CampaignBriefPart): boolean =>
  !only || only.includes(part);

// The prompt block that hands the model the player's text: the sections to build around,
// and the seeds to keep.
export const answersPromptContext = (given: Partial<Record<CampaignBriefSection, string>>, seeds: EncounterSeed[] | undefined): string => {
  const written = CAMPAIGN_BRIEF_SECTIONS.filter(section => given[section]).map(section => `${section}: ${given[section]}`);
  const parts: string[] = [];
  if (written.length > 0) {
    parts.push(`\n\nThe player already wrote these parts of the brief. Do not write these sections again. Build every section you write around them, keeping their names, places and villain exactly as written:\n"""\n${written.join('\n')}\n"""`);
  }
  if (seeds?.length) {
    const room = Math.max(0, MAX_SEEDS - seeds.length);
    parts.push(`\n\nThe player already wrote these encounter seeds:\n${JSON.stringify(seeds)}\nDo not repeat them or reuse their names. ${room > 0 ? `Your ENCOUNTER_SEEDS array holds only new seeds, at most ${room}, for stages theirs don't cover.` : 'Your ENCOUNTER_SEEDS array is empty.'}`);
  }
  return parts.join('');
};

// The drafted brief: for each wanted section in DM_PREP.md order, the player's text when
// they wrote one, otherwise the model's. Sections the model wrote that weren't asked for
// are left out.
export const assembleDraftedBrief = (
  drafted: string,
  given: Partial<Record<CampaignBriefSection, string>>,
  only: readonly CampaignBriefPart[] | undefined,
): string => {
  const fromModel = splitBriefSections(drafted);
  return CAMPAIGN_BRIEF_SECTIONS
    .filter(section => wantsPart(only, section))
    .flatMap(section => {
      const text = given[section] ?? fromModel[section];
      return text ? [`${section}: ${text}`] : [];
    })
    .join('\n');
};

// The player's seeds first, then drafted ones with new names, capped like every brief.
export const mergeDraftedSeeds = (written: EncounterSeed[] | undefined, drafted: EncounterSeed[] | null): EncounterSeed[] | null => {
  const names = new Set((written ?? []).map(seed => seed.name.toLowerCase()));
  const merged = [...(written ?? []), ...(drafted ?? []).filter(seed => !names.has(seed.name.toLowerCase()))];
  return merged.length > 0 ? merged.slice(0, MAX_SEEDS) : null;
};
