import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { checkDmPrep } from '../lib/dmPrepCheck.js';
import { normalizeEncounterSeeds } from '../lib/encounterSeeds.js';
import type { McpPrincipal } from '../services/accessTokenService.js';
import { joinDmPrep } from '../services/handWrittenDmPrep.js';
import { StorySummaryService } from '../services/storySummaryService.js';
import type { DmPrepCheckResult, DraftCampaignBriefResult } from '../types.js';
import { admitPaidCall } from './admission.js';
import { dedupPreview } from './previewDedup.js';
import { checkDmPrepInput, checkDmPrepOutput, draftDmPrepInput, draftDmPrepOutput } from './schemas.js';
import { audit, hasScope, principalKey, scopeHint, toolError } from './toolSupport.js';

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

export const registerCampaignTools = (server: McpServer, principal: McpPrincipal): void => {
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
};
