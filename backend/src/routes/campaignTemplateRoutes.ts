import { Router, type Response } from 'express';
import { z } from 'zod';
import { AI_HERO_ROLES, DEFAULT_AI_HERO_ROLE, HERO_PLAYED_BY, TEXT_LIMITS, partyKeepsFamilyHero, type AiHeroRole, type HeroPlayedBy } from '@dnd-fam-ftw/shared';
import { getUsageContext } from '../lib/usageContext.js';
import { deleteCampaignTemplate } from '../archive/campaignTemplateDeletion.js';
import { denyDeviceSessions } from '../middleware/auth.js';
import { registerSessionIdParam } from '../middleware/sessionParam.js';
import {
  campaignTemplateRepository,
  MAX_TEMPLATES_PER_REALM,
  type CampaignTemplateFields,
  type CampaignTemplateRecord,
} from '../repositories/campaignTemplateRepository.js';
import { MAX_TEMPLATE_PARTY, partyFromHeroes } from '../lib/templateParty.js';
import { carryOverSeedPictures, joinDmPrep, seedsWithoutPictures, splitHandWrittenDmPrep } from '../services/handWrittenDmPrep.js';
import { DIFFICULTY_VALUES, GAME_MODE_VALUES, type CampaignTemplate, type TemplateHero, type CampaignTemplateListResponse, type CampaignTemplateSummary } from '../types.js';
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
  // Who plays each hero of the ready party (#376), in the party's order.
  partyPlayers: z.array(z.object({
    playedBy: z.enum(HERO_PLAYED_BY as [HeroPlayedBy, ...HeroPlayedBy[]]),
    aiRole: z.enum(AI_HERO_ROLES as [AiHeroRole, ...AiHeroRole[]]).optional(),
  })).max(MAX_TEMPLATE_PARTY).optional(),
});

type PartyPlayers = NonNullable<z.infer<typeof patchBodySchema>['partyPlayers']>;

// The ready party with new players: an AI hero always has a role, a family hero none.
const withPartyPlayers = (party: TemplateHero[], players: PartyPlayers): TemplateHero[] => party.map((hero, index) => {
  const { playedBy: _playedBy, aiRole: _aiRole, ...who } = hero;
  const player = players[index];
  return player.playedBy === 'ai' ? { ...who, playedBy: 'ai', aiRole: player.aiRole ?? DEFAULT_AI_HERO_ROLE } : who;
});

// Saving an adventure's campaign: the name defaults to the adventure's name.
// includeParty (#160) saves the heroes as they were made, never their progress or items.
const saveFromAdventureSchema = z.object({
  name: nameText.optional(),
  description: descriptionText.optional(),
  includeParty: z.boolean().optional(),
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
  party: template.party,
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

const sendLimitReached = (res: Response): void => {
  res.status(409).json({
    error: 'template_limit_reached',
    message: `This realm already has ${MAX_TEMPLATES_PER_REALM} campaign templates. Delete one to save another.`,
    limit: MAX_TEMPLATES_PER_REALM,
  });
};

const sendEmptyDmPrep = (res: Response): void => {
  res.status(400).json({ error: 'dm_prep_required', message: 'A campaign template needs DM Prep.' });
};

export const createCampaignTemplateRouter = () => {
  const router = Router();
  registerSessionIdParam(router);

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
      sendLimitReached(res);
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
    let party: TemplateHero[] | undefined;
    if (body.partyPlayers !== undefined) {
      if (body.partyPlayers.length !== current.party.length) {
        res.status(400).json({ error: 'party_changed', message: 'The ready party changed since you opened it. Load the latest version and try again.' });
        return;
      }
      party = withPartyPlayers(current.party, body.partyPlayers);
      if (!partyKeepsFamilyHero(party)) {
        res.status(409).json({ error: 'needs_family_hero', message: 'A party needs at least one hero the family plays. Keep one hero as a family hero.' });
        return;
      }
    }
    const result = campaignTemplateRepository.update(req.namespaceId, templateId, body.expectedRevision, {
      name: body.name ?? current.name,
      description: body.description ?? current.description,
      worldDescription: body.worldDescription !== undefined ? body.worldDescription.trim() || null : current.worldDescription,
      difficulty: body.difficulty ?? current.difficulty,
      gameMode: body.gameMode ?? current.gameMode,
      ...dmPrep,
      ...(party ? { party } : {}),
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

  router.delete('/campaign-templates/:templateId', denyDeviceSessions, async (req, res) => {
    if (!await deleteCampaignTemplate(req.namespaceId, req.params.templateId as string)) {
      sendNotFound(res);
      return;
    }
    res.json({ success: true });
  });

  // An adventure's campaign as a new template: its DM Prep, seeds (with their pictures),
  // world description, difficulty and pacing, and with includeParty its heroes as they
  // were made. Never its story so far: turns, summary, progress, past encounters, hero
  // levels, XP, traits and items stay with the adventure. Finished adventures too.
  router.post('/session/:id/save-template', denyDeviceSessions, (req, res) => {
    const body = parseBody(req, res, saveFromAdventureSchema);
    if (!body) {
      return;
    }
    const session = req.session!;
    const dmPrep = session.dmPrep?.trim() ?? '';
    const seeds = session.dmPrepEncounters ?? [];
    if (!dmPrep && seeds.length === 0) {
      res.status(400).json({ error: 'dm_prep_required', message: 'This adventure has no DM Prep to save yet.' });
      return;
    }
    const result = campaignTemplateRepository.create(req.namespaceId, {
      name: body.name ?? (session.displayName.trim().slice(0, TEXT_LIMITS.templateName) || 'Saved campaign'),
      description: body.description ?? '',
      worldDescription: session.worldDescription?.trim() || null,
      difficulty: (DIFFICULTY_VALUES as readonly string[]).includes(session.difficulty) ? session.difficulty as CampaignTemplate['difficulty'] : 'normal',
      gameMode: session.gameMode ?? 'balanced',
      dmPrep,
      dmPrepEncounters: seeds.length ? seeds : null,
      ...(body.includeParty ? { party: partyFromHeroes(session.party) } : {}),
    }, getUsageContext()?.userId ?? null);
    if (!result.ok) {
      sendLimitReached(res);
      return;
    }
    res.status(201).json(toPublic(result.template));
  });

  return router;
};
