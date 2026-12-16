import { Router } from 'express';
import { z } from 'zod';
import { CAMPAIGN_BRIEF_SECTIONS, TEXT_LIMITS } from '@dnd-fam-ftw/shared';
import { ADVENTURE_FORMAT_VALUES, GAME_MODE_VALUES, type DraftCampaignBriefResult } from '../types.js';
import { normalizeEncounterSeeds } from '../lib/encounterSeeds.js';
import { requirePaidWork } from '../middleware/usageAdmission.js';
import { StorySummaryService } from '../services/storySummaryService.js';
import { sendRateLimitResponse } from './routeErrors.js';
import { parseBody } from './routeValidation.js';

// Drafts a campaign brief before any adventure exists: the AI fills the parts the player
// left empty and keeps theirs word for word. Nothing is stored.

const MAX_ANSWER_CHARS = TEXT_LIMITS.campaignAnswer;
const MAX_TEXT_CHARS = TEXT_LIMITS.worldDescription;

const draftBodySchema = z.object({
  worldDescription: z.string().max(MAX_TEXT_CHARS).optional(),
  displayName: z.string().max(200).optional(),
  difficulty: z.string().max(50).optional(),
  gameMode: z.enum(GAME_MODE_VALUES).optional(),
  adventureFormat: z.enum(ADVENTURE_FORMAT_VALUES).optional(),
  answers: z.partialRecord(z.enum(CAMPAIGN_BRIEF_SECTIONS), z.string().max(MAX_ANSWER_CHARS)).optional(),
  // Checked with the same rules as every stored seed; unusable seeds are left out.
  seeds: z.array(z.unknown()).max(20).optional(),
  only: z.array(z.enum([...CAMPAIGN_BRIEF_SECTIONS, 'ENCOUNTER_SEEDS'])).min(1).optional(),
});

export const createDmPrepDraftRouter = () => {
  const router = Router();

  router.post('/dm-prep/draft', requirePaidWork('website'), async (req, res) => {
    const body = parseBody(req, res, draftBodySchema);
    if (!body) {
      return;
    }
    try {
      const drafted = await StorySummaryService.draftCampaignBrief({
        ...body,
        seeds: (body.seeds && normalizeEncounterSeeds(body.seeds)) ?? undefined,
        label: 'draft',
      });
      if (!drafted) {
        res.status(502).json({ error: 'draft_failed', message: 'The campaign brief could not be drafted. Try again.' });
        return;
      }
      const result: DraftCampaignBriefResult = drafted;
      res.json(result);
    } catch (error: unknown) {
      if (sendRateLimitResponse(res, error)) {
        return;
      }
      console.warn('[Campaign] Draft brief failed:', error);
      res.status(502).json({ error: 'draft_failed', message: 'The campaign brief could not be drafted. Try again.' });
    }
  });

  return router;
};
