import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { checkDmPrep } from '../lib/dmPrepCheck.js';
import { campaignTemplateRepository, MAX_TEMPLATES_PER_REALM } from '../repositories/campaignTemplateRepository.js';
import { normalizeEncounterSeeds } from '../lib/encounterSeeds.js';
import type { McpPrincipal } from '../services/accessTokenService.js';
import { saveAdventureAsTemplate } from '../services/campaignTemplateSave.js';
import { updateDmPrep } from '../services/dmPrepEditService.js';
import { joinDmPrep, seedsWithoutPictures } from '../services/handWrittenDmPrep.js';
import { StorySummaryService } from '../services/storySummaryService.js';
import type { DmPrepCheckResult, DraftCampaignBriefResult, EncounterSeed, SessionState } from '../types.js';
import { admitPaidCall } from './admission.js';
import { dedupPreview } from './previewDedup.js';
import {
  checkDmPrepInput, checkDmPrepOutput, draftDmPrepInput, draftDmPrepOutput, getDmPrepInput, getDmPrepOutput, listCampaignTemplatesInput, listCampaignTemplatesOutput,
  saveCampaignTemplateInput, saveCampaignTemplateOutput, updateDmPrepInput, updateDmPrepOutput,
} from './schemas.js';
import { audit, hasScope, loadOwnedSession, NOT_FOUND_MESSAGE, principalKey, scopeHint, toolError } from './toolSupport.js';

// Campaign building over MCP: the same check and draft the website wizard uses. Every
// adventure with DM Prep is long-lived, so both work for a long-lived adventure. These
// tools return DM Prep, which holds the campaign's secrets.

const SECRETS_NOTE = 'DM Prep holds the campaign\'s secrets: show it to the person building the campaign, never read it aloud at the table.';

class AdmissionRefused extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
  }
}

const toCheckView = (result: DmPrepCheckResult) => ({
  sections: result.sections,
  hasSeedBlock: result.hasSeedBlock,
  seeds: result.seeds.map(seed => ({ name: seed.name, enemyCount: seed.enemyCount, roles: seed.roles, stage: seed.stage ?? null, minLevel: seed.minLevel ?? null })),
  skippedSeeds: result.skippedSeeds.map(seed => ({ index: seed.index, name: seed.name ?? null, reason: seed.reason, field: seed.field ?? null })),
  gates: result.gates,
  warnings: result.warnings,
});

const renderCheckText = (result: DmPrepCheckResult): string => {
  const lines = [
    result.sections.length > 0 ? `Sections found: ${result.sections.join(', ')}.` : 'No section labels found: the game reads it as plain notes.',
    result.hasSeedBlock ? `${result.seeds.length} encounter seed(s) will be used${result.seeds.length > 0 ? `: ${result.seeds.map(seed => seed.name).join(', ')}` : ''}.` : 'No encounter seeds: the DM makes encounters up as the story goes.',
  ];
  if (result.gates.length > 0) {
    lines.push(`Places that open at a party level: ${result.gates.map(gate => `${gate.name} (level ${gate.minLevel})`).join(', ')}.`);
  }
  lines.push(result.warnings.length > 0 ? `Worth a look:\n${result.warnings.map(warning => `- ${warning}`).join('\n')}` : 'Nothing needs a look.');
  return lines.join('\n');
};

// An adventure's DM Prep as one text: the stored prose and seeds (pictures left out),
// checked for the adventure's own format.
const storedDmPrep = (session: SessionState, prose: string | null | undefined, stored: EncounterSeed[] | null | undefined) => {
  const seeds = stored?.length ? seedsWithoutPictures(stored) : null;
  const text = joinDmPrep(prose ?? '', seeds);
  return { text, seeds, check: checkDmPrep(text, session.adventure?.format ?? 'long_lived') };
};

export const registerCampaignTools = (server: McpServer, principal: McpPrincipal): void => {
  server.registerTool('list_campaign_templates', {
    title: 'List saved campaigns',
    description: 'List this realm\'s campaign templates: saved campaigns to start a new long-lived adventure from with create_adventure and templateId. '
      + 'Each has a name, a one-line premise, how many prepared encounters it has, and whether it comes with a ready party. '
      + 'The DM Prep itself is not listed: read it with get_dm_prep once the adventure exists. Free, changes nothing.',
    inputSchema: listCampaignTemplatesInput,
    outputSchema: listCampaignTemplatesOutput,
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  }, async () => {
    const startedAt = Date.now();
    if (!hasScope(principal, 'adventures:read')) {
      audit(principal, 'list_campaign_templates', startedAt, 'forbidden');
      return toolError('This connection cannot read adventures.');
    }
    const templates = campaignTemplateRepository.list(principal.namespaceId).map(template => ({
      id: template.id,
      name: template.name,
      description: template.description,
      encounterCount: template.dmPrepEncounters.length,
      hasParty: template.party.length > 0,
      partySize: template.party.length,
    }));
    audit(principal, 'list_campaign_templates', startedAt, 'ok');
    const lines = templates.map(template => `- ${template.name} (id ${template.id})${template.description ? `: ${template.description}` : ''}`
      + `${template.hasParty ? ` Comes with a ready party of ${template.partySize}.` : ''}`);
    return {
      content: [{
        type: 'text',
        text: templates.length > 0
          ? `Saved campaigns in this realm:\n${lines.join('\n')}\n\nStart one with create_adventure and its templateId.`
          : 'This realm has no saved campaigns yet. Save one from an adventure with DM Prep with save_campaign_template.',
      }],
      structuredContent: { templates, limit: MAX_TEMPLATES_PER_REALM },
    };
  });

  server.registerTool('check_dm_prep', {
    title: 'Check DM Prep',
    description: 'Check DM Prep the player is building, without any AI call: which sections and encounter seeds the game will read, which seeds are skipped and why, level-gated places, and warnings in plain words. '
      + `Free, changes nothing, needs no adventure. ${SECRETS_NOTE}`,
    inputSchema: checkDmPrepInput,
    outputSchema: checkDmPrepOutput,
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  }, async ({ dmPrep }) => {
    const startedAt = Date.now();
    if (!hasScope(principal, 'adventures:read')) {
      audit(principal, 'check_dm_prep', startedAt, 'forbidden');
      return toolError('This connection cannot read adventures.');
    }
    const result = checkDmPrep(dmPrep, 'long_lived');
    audit(principal, 'check_dm_prep', startedAt, 'ok');
    return {
      content: [{ type: 'text', text: renderCheckText(result) }],
      structuredContent: toCheckView(result),
    };
  });

  server.registerTool('draft_dm_prep', {
    title: 'Draft DM Prep',
    description: 'Draft DM Prep for a new long-lived campaign around what the player already said: their answers and seeds are kept word for word and the rest is written for them (or only the parts in "only"). '
      + 'Stores nothing: show the draft, check it with check_dm_prep, and pass the returned dmPrep to create_adventure once the player is happy. '
      + `Spends AI budget. ${SECRETS_NOTE}`,
    inputSchema: draftDmPrepInput,
    outputSchema: draftDmPrepOutput,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async ({ worldDescription, difficulty, pacing, answers, seeds, only, requestId }) => {
    const startedAt = Date.now();
    if (!hasScope(principal, 'adventures:create')) {
      audit(principal, 'draft_dm_prep', startedAt, 'forbidden');
      return toolError(`This connection cannot start new adventures, so it cannot draft DM Prep for one. ${scopeHint(principal, 'Start new adventures')}`);
    }
    const request = {
      ...(worldDescription && { worldDescription }),
      ...(difficulty && { difficulty }),
      ...(pacing && { gameMode: pacing }),
      ...(answers && { answers }),
      ...(seeds && { seeds }),
      ...(only && { only }),
    };
    const run = async (): Promise<DraftCampaignBriefResult | null> => {
      const admission = admitPaidCall(principal);
      if (!admission.ok) {
        throw new AdmissionRefused(admission.code, admission.message);
      }
      return StorySummaryService.draftCampaignBrief({
        ...request,
        seeds: (seeds && normalizeEncounterSeeds(seeds)) ?? undefined,
        adventureFormat: 'long_lived',
        label: 'mcp draft',
      });
    };
    let drafted: DraftCampaignBriefResult | null;
    let replayed: boolean;
    try {
      // A retry after a lost response returns the first draft instead of paying again.
      const deduped = dedupPreview(`${principalKey(principal)}:draft_dm_prep:${requestId}`, request, run);
      if (deduped.type === 'conflict') {
        audit(principal, 'draft_dm_prep', startedAt, 'request_id_conflict');
        return toolError('This requestId was already used for a different draft. Use a new requestId.', 'request_id_conflict');
      }
      replayed = deduped.replayed;
      drafted = await deduped.result;
    } catch (err) {
      if (err instanceof AdmissionRefused) {
        audit(principal, 'draft_dm_prep', startedAt, err.code);
        return toolError(err.message, err.code);
      }
      const code = (err as { status?: number })?.status === 429 ? 'rate_limit' : 'draft_failed';
      console.warn('[MCP] draft_dm_prep failed:', err);
      audit(principal, 'draft_dm_prep', startedAt, code);
      return toolError(code === 'rate_limit'
        ? 'The AI is overwhelmed right now. Wait a moment, then try again with a new requestId.'
        : 'The DM Prep could not be drafted. Try again with a new requestId.', code);
    }
    if (!drafted) {
      audit(principal, 'draft_dm_prep', startedAt, 'draft_failed');
      return toolError('The DM Prep could not be drafted. Try again with a new requestId.', 'draft_failed');
    }
    const dmPrep = joinDmPrep(drafted.brief, drafted.seeds);
    audit(principal, 'draft_dm_prep', startedAt, replayed ? 'replayed' : 'ok');
    return {
      content: [{ type: 'text', text: `Draft DM Prep (secret: for the person building the campaign, not for the table):\n\n${dmPrep}` }],
      structuredContent: { brief: drafted.brief, seeds: drafted.seeds, dmPrep, replayed },
    };
  });

  server.registerTool('get_dm_prep', {
    title: 'Read an adventure\'s DM Prep',
    description: 'Read the DM Prep of an adventure in this realm, to help tune a campaign between game nights: the text with its encounter seeds, and the same check as check_dm_prep. '
      + `Free, changes nothing. ${SECRETS_NOTE}`,
    inputSchema: getDmPrepInput,
    outputSchema: getDmPrepOutput,
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
  }, async ({ adventureId }) => {
    const startedAt = Date.now();
    if (!hasScope(principal, 'adventures:read')) {
      audit(principal, 'get_dm_prep', startedAt, 'forbidden');
      return toolError('This connection cannot read adventures.');
    }
    const session = await loadOwnedSession(principal, adventureId);
    if (!session) {
      audit(principal, 'get_dm_prep', startedAt, 'not_found');
      return toolError(NOT_FOUND_MESSAGE);
    }
    const { text, seeds, check } = storedDmPrep(session, session.dmPrep, session.dmPrepEncounters);
    const finished = !!session.gameOver;
    audit(principal, 'get_dm_prep', startedAt, 'ok', adventureId);
    const heading = text
      ? `DM Prep for ${session.displayName ?? 'this adventure'} (secret: for the person building the campaign, not for the table):\n\n${text}`
      : `${session.displayName ?? 'This adventure'} has no DM Prep yet.`;
    return {
      content: [{ type: 'text', text: `${heading}\n\n${renderCheckText(check)}${finished ? '\n\nThe adventure has ended, so its DM Prep can no longer change.' : ''}` }],
      structuredContent: { adventureId, dmPrep: text || null, seeds, check: toCheckView(check), finished, revision: session.revision ?? 0 },
    };
  });

  server.registerTool('update_dm_prep', {
    title: 'Change an adventure\'s DM Prep',
    description: 'Replace the DM Prep of an adventure in this realm, only when the person building the campaign asks. Read it with get_dm_prep first and send the whole new text. '
      + 'Mid-adventure, only the hidden plan for what comes next changes: the story so far, the goal the players see and their progress stay. A trailing ENCOUNTER_SEEDS: block replaces the stored seeds; without one they are kept. '
      + `Refused for a finished adventure. Spends AI budget. ${SECRETS_NOTE}`,
    inputSchema: updateDmPrepInput,
    outputSchema: updateDmPrepOutput,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async ({ adventureId, expectedRevision, dmPrep }) => {
    const startedAt = Date.now();
    if (!hasScope(principal, 'adventures:play')) {
      audit(principal, 'update_dm_prep', startedAt, 'forbidden');
      return toolError(`This connection cannot change adventures. ${scopeHint(principal, 'Play turns')}`);
    }
    const session = await loadOwnedSession(principal, adventureId);
    if (!session) {
      audit(principal, 'update_dm_prep', startedAt, 'not_found');
      return toolError(NOT_FOUND_MESSAGE);
    }
    // Saving recompiles the hidden plan and the image brief in the background.
    const admission = admitPaidCall(principal);
    if (!admission.ok) {
      audit(principal, 'update_dm_prep', startedAt, admission.code, adventureId);
      return toolError(admission.message, admission.code);
    }
    const result = updateDmPrep(session, dmPrep, expectedRevision, principal.namespaceId);
    if (!result.ok) {
      const code = String(result.body.error ?? 'conflict');
      audit(principal, 'update_dm_prep', startedAt, code, adventureId);
      return toolError(String(result.body.message ?? 'The DM Prep cannot change right now.'), code);
    }
    const seeds = result.patch.dmPrepEncounters === undefined ? session.dmPrepEncounters : result.patch.dmPrepEncounters;
    const { check } = storedDmPrep(session, result.patch.dmPrep, seeds);
    audit(principal, 'update_dm_prep', startedAt, 'ok', adventureId);
    return {
      content: [{ type: 'text', text: `The DM Prep is saved (revision ${result.revision}). It shapes what comes next; the story so far stays as it is.\n\n${renderCheckText(check)}` }],
      structuredContent: { adventureId, revision: result.revision, seedCount: seeds?.length ?? 0, check: toCheckView(check) },
    };
  });

  server.registerTool('save_campaign_template', {
    title: 'Save as a campaign template',
    description: 'Save an adventure\'s campaign as a template to replay later, like the website\'s "Save as template": its DM Prep, encounter seeds, world, difficulty and pacing, and with includeParty its heroes as they were made. '
      + 'Never the story so far, levels, XP, traits or items. Needs DM Prep. Start it later with create_adventure and the returned templateId. Free: no AI cost.',
    inputSchema: saveCampaignTemplateInput,
    outputSchema: saveCampaignTemplateOutput,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  }, async ({ adventureId, name, description, includeParty }) => {
    const startedAt = Date.now();
    const tool = 'save_campaign_template';
    if (!hasScope(principal, 'adventures:create')) {
      audit(principal, tool, startedAt, 'forbidden');
      return toolError(`This connection cannot save campaigns. ${scopeHint(principal, 'Start new adventures')}`);
    }
    const session = await loadOwnedSession(principal, adventureId);
    if (!session) {
      audit(principal, tool, startedAt, 'not_found');
      return toolError(NOT_FOUND_MESSAGE);
    }
    const result = saveAdventureAsTemplate(principal.namespaceId, session, { name, description, includeParty }, principal.userId);
    if (!result.ok) {
      audit(principal, tool, startedAt, result.error, adventureId);
      return toolError(result.message, result.error);
    }
    const { template } = result;
    audit(principal, tool, startedAt, 'ok', adventureId);
    return {
      content: [{ type: 'text', text: `Saved the campaign as "${template.name}" (template id ${template.id})${template.hasParty ? ' with its party' : ''}. Start it again with create_adventure and this templateId.` }],
      structuredContent: { templateId: template.id, name: template.name, hasParty: template.hasParty },
    };
  });
};
