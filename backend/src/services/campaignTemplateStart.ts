import { maxHpForLevel } from '@dnd-fam-ftw/shared';
import { createId } from '../lib/ids.js';
import type { CampaignTemplateRecord } from '../repositories/campaignTemplateRepository.js';
import type { Character, Difficulty, GameMode, SessionState, TemplateHero } from '../types.js';
import { getStartingMaxHp } from './characterHpService.js';
import { ImageService } from './imageService.js';
import { carryOverSeedPictures, splitHandWrittenDmPrep, type HandWrittenDmPrep } from './handWrittenDmPrep.js';

// Starting an adventure from a campaign template (#159). What the request sends wins, so
// "Modify before creating" can change anything; the rest comes from the template. The
// template itself is only read, and the adventure gets its own copy of the seeds, so the
// two never change each other.

export type TemplateStartRequest = {
  worldDescription?: string;
  difficulty?: Difficulty;
  gameMode?: GameMode;
  // Omitted: the template's DM Prep as saved. Sent (even empty): this text instead.
  dmPrep?: string;
};

export type TemplateStart = {
  worldDescription?: string;
  difficulty: Difficulty;
  gameMode: GameMode;
  // Null when there is no DM Prep at all, so the AI writes one as for any adventure.
  handWritten: HandWrittenDmPrep | null;
};

const templateDmPrep = (template: CampaignTemplateRecord): HandWrittenDmPrep | null => {
  const seeds = template.dmPrepEncounters.length ? structuredClone(template.dmPrepEncounters) : null;
  if (!template.dmPrep.trim() && !seeds) {
    return null;
  }
  return { dmPrep: template.dmPrep, seeds };
};

// Seeds sent with the request keep the template's pictures where an enemy or area keeps
// its name, so they are not painted again.
const requestDmPrep = (text: string, template: CampaignTemplateRecord): HandWrittenDmPrep | null => {
  if (!text.trim()) {
    return null;
  }
  const split = splitHandWrittenDmPrep(text);
  return split.seeds ? { ...split, seeds: carryOverSeedPictures(split.seeds, template.dmPrepEncounters) } : split;
};

export const startFromTemplate = (template: CampaignTemplateRecord, request: TemplateStartRequest): TemplateStart => {
  const worldDescription = request.worldDescription ?? template.worldDescription ?? undefined;
  return {
    ...(worldDescription ? { worldDescription } : {}),
    difficulty: request.difficulty ?? template.difficulty,
    gameMode: request.gameMode ?? template.gameMode,
    handWritten: request.dmPrep === undefined ? templateDmPrep(template) : requestDmPrep(request.dmPrep, template),
  };
};

// A template's ready party (#160) as fresh heroes of a new adventure: new ids, level 1,
// full HP, no items, and the same players (an AI hero stays an AI hero with its role). Portraits are reused; a hero saved without one gets initials.
export const heroesFromTemplateParty = (party: TemplateHero[], session: SessionState): Character[] => party.map(hero => {
  const maxHp = session.adventure?.format === 'long_lived'
    ? maxHpForLevel(getStartingMaxHp(hero.class), 1)
    : getStartingMaxHp(hero.class);
  return {
    id: createId(),
    name: hero.name,
    class: hero.class,
    species: hero.species,
    quirk: hero.quirk,
    stats: { ...hero.stats },
    ...(hero.gender ? { gender: hero.gender } : {}),
    ...(hero.history ? { history: hero.history } : {}),
    ...(hero.playedBy === 'ai' ? { playedBy: 'ai' as const, aiRole: hero.aiRole } : {}),
    avatarUrl: hero.avatarUrl ?? ImageService.generateInitialsSvg(hero.name, session.id),
    hp: maxHp,
    max_hp: maxHp,
    status: 'active',
    inventory: [],
    level: 1,
    xp: 0,
  };
});
