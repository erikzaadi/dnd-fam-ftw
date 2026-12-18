import { TEXT_LIMITS } from '@dnd-fam-ftw/shared';
import { partyFromHeroes } from '../lib/templateParty.js';
import { campaignTemplateRepository, MAX_TEMPLATES_PER_REALM, type CampaignTemplateRecord } from '../repositories/campaignTemplateRepository.js';
import { DIFFICULTY_VALUES, type CampaignTemplate, type SessionState } from '../types.js';

// Saving an adventure's campaign as a template (#156, #160), for the website's
// "Save as template" and the MCP save_campaign_template tool. Saves the DM Prep, its
// encounter seeds, the world description, difficulty and pacing, and with includeParty
// its heroes as they were made. Never the story so far: turns, summary, progress, past
// encounters, hero levels, XP, traits and items stay with the adventure. Finished
// adventures too.

export type SaveTemplateRequest = {
  // Defaults to the adventure's name.
  name?: string;
  description?: string;
  includeParty?: boolean;
};

export type SaveTemplateResult =
  | { ok: true; template: CampaignTemplateRecord }
  | { ok: false; error: 'dm_prep_required'; message: string }
  | { ok: false; error: 'template_limit_reached'; message: string; limit: number };

export const saveAdventureAsTemplate = (
  namespaceId: string,
  session: SessionState,
  request: SaveTemplateRequest,
  createdByUserId: string | null,
): SaveTemplateResult => {
  const dmPrep = session.dmPrep?.trim() ?? '';
  const seeds = session.dmPrepEncounters ?? [];
  if (!dmPrep && seeds.length === 0) {
    return { ok: false, error: 'dm_prep_required', message: 'This adventure has no DM Prep to save yet.' };
  }
  const result = campaignTemplateRepository.create(namespaceId, {
    name: request.name ?? (session.displayName.trim().slice(0, TEXT_LIMITS.templateName) || 'Saved campaign'),
    description: request.description ?? '',
    worldDescription: session.worldDescription?.trim() || null,
    difficulty: (DIFFICULTY_VALUES as readonly string[]).includes(session.difficulty) ? session.difficulty as CampaignTemplate['difficulty'] : 'normal',
    gameMode: session.gameMode ?? 'balanced',
    dmPrep,
    dmPrepEncounters: seeds.length ? seeds : null,
    ...(request.includeParty ? { party: partyFromHeroes(session.party) } : {}),
  }, createdByUserId);
  if (!result.ok) {
    return {
      ok: false,
      error: 'template_limit_reached',
      message: `This realm already has ${MAX_TEMPLATES_PER_REALM} campaign templates. Delete one to save another.`,
      limit: MAX_TEMPLATES_PER_REALM,
    };
  }
  return { ok: true, template: result.template };
};
