import { Router, type Response } from 'express';
import { z } from 'zod';
import { TEXT_LIMITS } from '@dnd-fam-ftw/shared';
import { getUsageContext } from '../lib/usageContext.js';
import { denyDeviceSessions } from '../middleware/auth.js';
import {
  campaignTemplateRepository,
  MAX_TEMPLATES_PER_REALM,
  type CampaignTemplateFields,
  type CampaignTemplateRecord,
} from '../repositories/campaignTemplateRepository.js';
import { carryOverSeedPictures, joinDmPrep, seedsWithoutPictures, splitHandWrittenDmPrep } from '../services/handWrittenDmPrep.js';
import { DIFFICULTY_VALUES, GAME_MODE_VALUES, type CampaignTemplate, type CampaignTemplateListResponse, type CampaignTemplateSummary } from '../types.js';
import { parseBody } from './routeValidation.js';

// Campaign templates (#156): storage and API, scoped to the request's realm. A template
// in another realm answers 404. Any member may read and change them; TV sign-ins may
// only read (they can start adventures, never manage templates).
//
// DM Prep travels as one text, prose plus a trailing ENCOUNTER_SEEDS block, like the
// campaign wizard's edit (GET /session/:id/dm-prep). The text is the whole campaign:
// a save without a seed block leaves the template with no seeds. Pictures are never
// taken from the text; seeds that keep their names keep the pictures they had.

const nameText = z.string().trim().min(1).max(TEXT_LIMITS.templateName);
const descriptionText = z.string().trim().max(TEXT_LIMITS.templateDescription);
const worldDescriptionText = z.string().max(TEXT_LIMITS.worldDescription);
const dmPrepText = z.string().max(TEXT_LIMITS.dmPrep);

const createBodySchema = z.object({
  name: nameText,
  description: descriptionText.optional(),
  worldDescription: worldDescriptionText.optional(),
  difficulty: z.enum(DIFFICULTY_VALUES).optional(),
  gameMode: z.enum(GAME_MODE_VALUES).optional(),
  dmPrep: dmPrepText,
});

const patchBodySchema = z.object({
  expectedRevision: z.number().int().min(0),
  name: nameText.optional(),
  description: descriptionText.optional(),
  worldDescription: worldDescriptionText.optional(),
  difficulty: z.enum(DIFFICULTY_VALUES).optional(),
  gameMode: z.enum(GAME_MODE_VALUES).optional(),
  dmPrep: dmPrepText.optional(),
});

const toSummary = (template: CampaignTemplateRecord): CampaignTemplateSummary => ({
  id: template.id,
  name: template.name,
  description: template.description,
  encounterCount: template.dmPrepEncounters.length,
  hasParty: template.hasParty,
  revision: template.revision,
  createdAt: template.createdAt,
  updatedAt: template.updatedAt,
});

const toPublic = (template: CampaignTemplateRecord): CampaignTemplate => ({
  ...toSummary(template),
  ...(template.worldDescription ? { worldDescription: template.worldDescription } : {}),
  difficulty: template.difficulty,
  gameMode: template.gameMode,
  dmPrep: joinDmPrep(template.dmPrep, template.dmPrepEncounters.length ? seedsWithoutPictures(template.dmPrepEncounters) : null),
});

// The stored DM Prep for a text, or null when the text holds nothing.
const splitDmPrep = (text: string, previous: CampaignTemplateRecord | null): Pick<CampaignTemplateFields, 'dmPrep' | 'dmPrepEncounters'> | null => {
  const { dmPrep, seeds } = splitHandWrittenDmPrep(text.trim());
  const prose = dmPrep.trim();
  if (!prose && !seeds?.length) {
    return null;
  }
  return { dmPrep: prose, dmPrepEncounters: seeds ? carryOverSeedPictures(seeds, previous?.dmPrepEncounters) : null };
};

const sendNotFound = (res: Response): void => {
  res.status(404).json({ error: 'not_found', message: 'That campaign template does not exist in this realm.' });
};

const sendEmptyDmPrep = (res: Response): void => {
  res.status(400).json({ error: 'dm_prep_required', message: 'A campaign template needs DM Prep.' });
};

export const createCampaignTemplateRouter = () => {
  const router = Router();

  router.get('/campaign-templates', (req, res) => {
    const body: CampaignTemplateListResponse = {
      templates: campaignTemplateRepository.list(req.namespaceId).map(toSummary),
      limit: MAX_TEMPLATES_PER_REALM,
    };
    res.json(body);
  });

  router.post('/campaign-templates', denyDeviceSessions, (req, res) => {
    const body = parseBody(req, res, createBodySchema);
    if (!body) {
      return;
    }
    const dmPrep = splitDmPrep(body.dmPrep, null);
    if (!dmPrep) {
      sendEmptyDmPrep(res);
      return;
    }
    const result = campaignTemplateRepository.create(req.namespaceId, {
      name: body.name,
      description: body.description ?? '',
      worldDescription: body.worldDescription?.trim() || null,
      difficulty: body.difficulty ?? 'normal',
      gameMode: body.gameMode ?? 'balanced',
      ...dmPrep,
    }, getUsageContext()?.userId ?? null);
    if (!result.ok) {
      res.status(409).json({
        error: 'template_limit_reached',
        message: `This realm already has ${MAX_TEMPLATES_PER_REALM} campaign templates. Delete one to save another.`,
        limit: MAX_TEMPLATES_PER_REALM,
      });
      return;
    }
    res.status(201).json(toPublic(result.template));
  });

  router.get('/campaign-templates/:templateId', (req, res) => {
    const template = campaignTemplateRepository.get(req.namespaceId, req.params.templateId as string);
    if (!template) {
      sendNotFound(res);
      return;
    }
    res.json(toPublic(template));
  });

  router.patch('/campaign-templates/:templateId', denyDeviceSessions, (req, res) => {
    const body = parseBody(req, res, patchBodySchema);
    if (!body) {
      return;
    }
    const templateId = req.params.templateId as string;
    const current = campaignTemplateRepository.get(req.namespaceId, templateId);
    if (!current) {
      sendNotFound(res);
      return;
    }
    let dmPrep: Pick<CampaignTemplateFields, 'dmPrep' | 'dmPrepEncounters'> = { dmPrep: current.dmPrep, dmPrepEncounters: current.dmPrepEncounters };
    if (body.dmPrep !== undefined) {
      const next = splitDmPrep(body.dmPrep, current);
      if (!next) {
        sendEmptyDmPrep(res);
        return;
      }
      dmPrep = next;
    }
    const result = campaignTemplateRepository.update(req.namespaceId, templateId, body.expectedRevision, {
      name: body.name ?? current.name,
      description: body.description ?? current.description,
      worldDescription: body.worldDescription !== undefined ? body.worldDescription.trim() || null : current.worldDescription,
      difficulty: body.difficulty ?? current.difficulty,
      gameMode: body.gameMode ?? current.gameMode,
      ...dmPrep,
    });
    if (!result.ok) {
      if (result.reason === 'not_found') {
        sendNotFound(res);
        return;
      }
      res.status(409).json({
        error: 'stale_revision',
        message: 'This template changed since you opened it. Load the latest version and try again.',
        currentRevision: result.currentRevision,
      });
      return;
    }
    res.json(toPublic(result.template));
  });

  router.delete('/campaign-templates/:templateId', denyDeviceSessions, (req, res) => {
    if (!campaignTemplateRepository.delete(req.namespaceId, req.params.templateId as string)) {
      sendNotFound(res);
      return;
    }
    res.json({ success: true });
  });

  return router;
};
