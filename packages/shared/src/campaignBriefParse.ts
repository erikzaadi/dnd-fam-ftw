import { CAMPAIGN_BRIEF_SECTIONS } from './campaignBrief.js';
import type { CampaignBriefSection, CampaignPlace, CampaignStoryAnswers } from './campaignBrief.js';
import { MAX_HERO_LEVEL, MIN_HERO_LEVEL } from './heroProgression.js';
import type { EncounterSeed } from './types.js';

// Reading DM Prep text back into its parts: the drafting service reads a model's brief,
// and the campaign wizard opens an adventure's DM Prep in its steps (briefToAnswers).

// How each section label may be written at the start of a line ("**Villain:**", "## TONE:").
export const BRIEF_LABEL_PATTERNS: Record<CampaignBriefSection, string> = {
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

const labelRe = () => new RegExp(`^[\\s*_#>-]*(${Object.values(BRIEF_LABEL_PATTERNS).join('|')})[\\s*_]*:[\\s*_]*`, 'gim');
const SEED_LABEL_RE = /^[\s*_#>-]*ENCOUNTER_SEEDS[\s*_]*:/im;

const sectionOf = (label: string): CampaignBriefSection | undefined =>
  CAMPAIGN_BRIEF_SECTIONS.find(section => new RegExp(`^${BRIEF_LABEL_PATTERNS[section]}$`, 'i').test(label.trim()));

interface BriefPiece {
  section: CampaignBriefSection;
  text: string;
}

// The labelled pieces of a prose brief in order, and the text before the first label.
const briefPieces = (text: string): { preamble: string; pieces: BriefPiece[] } => {
  const matches = [...text.matchAll(labelRe())];
  const pieces = matches.flatMap((match, index): BriefPiece[] => {
    const section = sectionOf(match[1]);
    const end = index + 1 < matches.length ? matches[index + 1].index : text.length;
    return section ? [{ section, text: text.slice(match.index + match[0].length, end).trim() }] : [];
  });
  return { preamble: (matches.length > 0 ? text.slice(0, matches[0].index) : text).trim(), pieces };
};

// The text of each labelled section in a brief; text before the first label is dropped.
export const splitBriefSections = (brief: string): Partial<Record<CampaignBriefSection, string>> => {
  const sections: Partial<Record<CampaignBriefSection, string>> = {};
  for (const { section, text } of briefPieces(brief).pieces) {
    if (text && sections[section] === undefined) {
      sections[section] = text;
    }
  }
  return sections;
};

const GATE_RE = /\(\s*(?:level|lvl)\s*(\d+)\s*(?:\+|and up|or higher)?\s*\)/i;
const LIST_LINE_RE = /^\s*(?:[-*•]|\d+[.)])\s+/;

const placeFromLine = (line: string): CampaignPlace | null => {
  let text = line.replace(LIST_LINE_RE, '').replace(/\*\*/g, '').trim();
  if (!text) {
    return null;
  }
  let minLevel: number | null = null;
  const gate = GATE_RE.exec(text);
  if (gate) {
    const level = Number(gate[1]);
    minLevel = level >= MIN_HERO_LEVEL && level <= MAX_HERO_LEVEL ? level : null;
    text = `${text.slice(0, gate.index)}${text.slice(gate.index + gate[0].length)}`.replace(/\s+([:,])/g, '$1').trim();
  }
  // A colon separates name and description; without one, a spaced dash does.
  const split = /:\s+|:$/.exec(text) ?? /\s+[-–—]\s+/.exec(text);
  const name = (split ? text.slice(0, split.index) : text).trim();
  const description = split ? text.slice(split.index + split[0].length).trim() : '';
  return name ? { name, description, minLevel } : null;
};

// A LOCATIONS section as places: one per line, with its "(level N+)" gate.
export const parsePlaces = (text: string): CampaignPlace[] =>
  text.split('\n').map(placeFromLine).filter((place): place is CampaignPlace => place !== null);

// A section written as a list, one place per line, reads back as places; anything else
// stays as text so nothing is lost.
const isPlaceList = (text: string): boolean => {
  const lines = text.split('\n').filter(line => line.trim());
  return lines.length > 0 && lines.every(line => LIST_LINE_RE.test(line));
};

const sectionText = (section: CampaignBriefSection, text: string): string =>
  text.includes('\n') || text.startsWith('- ') ? `${section}:\n${text}` : `${section}: ${text}`;

const readSeeds = (block: string): EncounterSeed[] | null => {
  const tryParse = (json: string): unknown => {
    try {
      return JSON.parse(json);
    } catch {
      return null;
    }
  };
  const start = block.indexOf('[');
  const end = block.lastIndexOf(']');
  const parsed = tryParse(block.trim()) ?? (start >= 0 && end > start ? tryParse(block.slice(start, end + 1)) : null);
  if (!Array.isArray(parsed)) {
    return null;
  }
  return parsed.filter((seed): seed is EncounterSeed => !!seed && typeof seed === 'object' && !Array.isArray(seed));
};

type TextAnswer = Exclude<keyof CampaignStoryAnswers, 'idea' | 'places' | 'seeds' | 'otherNotes'>;

const SECTION_ANSWERS: Partial<Record<CampaignBriefSection, TextAnswer>> = {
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

// The reverse of answersToBrief: each known section in its answer, the seed block as
// seeds, and everything else (text before the first label, sections the wizard has no
// step for, a second copy of a section, an unreadable seed block) in otherNotes, so
// nothing is lost. The premise becomes the world answer, whole.
export const briefToAnswers = (text: string): CampaignStoryAnswers => {
  const seedLabel = SEED_LABEL_RE.exec(text);
  const prose = seedLabel ? text.slice(0, seedLabel.index) : text;
  const answers: CampaignStoryAnswers = {};
  const notes: string[] = [];
  const { preamble, pieces } = briefPieces(prose);
  if (preamble) {
    notes.push(preamble);
  }
  const seen = new Set<CampaignBriefSection>();
  for (const { section, text: body } of pieces) {
    const field = SECTION_ANSWERS[section];
    if (body && !seen.has(section) && field) {
      answers[field] = body;
    } else if (body && !seen.has(section) && section === 'LOCATIONS' && isPlaceList(body)) {
      answers.places = parsePlaces(body);
    } else if (body) {
      notes.push(sectionText(section, body));
    }
    seen.add(section);
  }
  if (seedLabel) {
    const block = text.slice(seedLabel.index + seedLabel[0].length);
    const seeds = readSeeds(block);
    if (seeds) {
      answers.seeds = seeds;
    } else if (block.trim()) {
      notes.push(`ENCOUNTER_SEEDS:\n${block.trim()}`);
    }
  }
  if (notes.length > 0) {
    answers.otherNotes = notes.join('\n\n');
  }
  return answers;
};
