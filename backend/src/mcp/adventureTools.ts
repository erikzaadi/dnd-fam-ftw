import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { partyKeepsFamilyHero } from '@dnd-fam-ftw/shared';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { campaignTemplateRepository } from '../repositories/campaignTemplateRepository.js';
import { operationRepository } from '../repositories/operationRepository.js';
import type { McpPrincipal } from '../services/accessTokenService.js';
import { changeAdventureSettings, continueAdventureWorld, endAdventureHere, setAdventureImagePolicy, wrapUpAdventure } from '../services/adventureLifecycleCommands.js';
import { createAdventure, retryOpening, type CreateAdventureResult, type OneTapStartInput } from '../services/adventureCreationService.js';
import type { AcceptanceOutcome } from '../services/sessionOperationService.js';
import type { OperationAcceptedResponse } from '../types.js';
import { editHero } from '../services/heroEditService.js';
import { admitPaidCall } from './admission.js';
import { toHero, toMcpOperation } from './projection.js';
import { createAdventureInput, createAdventureOutput, editHeroInput, editHeroOutput, manageAdventureInput, manageAdventureOutput, quickStartAdventureInput, startOnboardingAdventureInput } from './schemas.js';
import { audit, hasScope, loadOwnedSession, NOT_FOUND_MESSAGE, scopeHint, toolError } from './toolSupport.js';

const RETRY_AFTER_SECONDS = 3;

const isPending = (status: string | undefined) => status === 'accepted' || status === 'running';

export const registerAdventureTools = (server: McpServer, principal: McpPrincipal): void => {
  server.registerTool('create_adventure', {
    title: 'Start a new adventure',
    description: 'Create a new text-only adventure in this realm from the player\'s idea, with an automatic party or heroes the player described, and start its opening scene. '
      + 'Optional difficulty and pacing, as on the website. With dmPrep (DM Prep the player built), the opening starts from it and the adventure is always long_lived. '
      + 'With templateId (from list_campaign_templates) instead, it starts from that saved campaign, with its ready party unless the player describes heroes, and is always long_lived. '
      + 'Returns the adventure ID and an operation: call get_operation to wait for the opening, then present it. Spends AI budget. Only when the player asks for a new adventure.',
    inputSchema: createAdventureInput,
    outputSchema: createAdventureOutput,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async ({ premise, heroes, partySize, format, images, difficulty, pacing, dmPrep, templateId, requestId }) => {
    const startedAt = Date.now();
    if (!hasScope(principal, 'adventures:create')) {
      audit(principal, 'create_adventure', startedAt, 'forbidden');
      return toolError(`This connection cannot start new adventures. ${scopeHint(principal, 'Start new adventures')}`);
    }
    if (templateId && dmPrep) {
      audit(principal, 'create_adventure', startedAt, 'invalid_request');
      return toolError('Send either templateId or dmPrep, not both. To change a template\'s DM Prep, start from it and edit it with update_dm_prep, or build new DM Prep.', 'invalid_request');
    }
    if (!templateId && !premise) {
      audit(principal, 'create_adventure', startedAt, 'invalid_request');
      return toolError('Say the player\'s idea in premise, or start from a saved campaign with templateId.', 'invalid_request');
    }
    if (Array.isArray(heroes) && heroes.some(hero => hero.aiRole && hero.playedBy !== 'ai')) {
      audit(principal, 'create_adventure', startedAt, 'invalid_request');
      return toolError('aiRole is only for an AI hero: send playedBy "ai" with it, or leave it out.', 'invalid_request');
    }
    if (Array.isArray(heroes) && !partyKeepsFamilyHero(heroes)) {
      audit(principal, 'create_adventure', startedAt, 'needs_family_hero');
      return toolError('A party needs at least one hero the family plays. Keep one hero as a family hero (leave out playedBy, or send "family").', 'needs_family_hero');
    }
    // Checked before anything is reserved; a template from another realm is not found.
    const template = templateId ? campaignTemplateRepository.get(principal.namespaceId, templateId) : null;
    if (templateId && !template) {
      audit(principal, 'create_adventure', startedAt, 'template_not_found');
      return toolError('That template is not in this realm. Call list_campaign_templates and pick one from it.', 'template_not_found');
    }
    const result = await createAdventure({
      // Keyed by user, so a replacement token can still resolve an interrupted create.
      ownerKey: `user:${principal.userId}`,
      namespaceId: principal.namespaceId,
      requestId,
      input: {
        ...(premise && { premise }),
        heroes: heroes ?? 'auto',
        ...(partySize !== undefined && { partySize }),
        // DM Prep always makes a long-lived adventure; stored that way so a retry with
        // or without format: one_evening is the same request.
        format: dmPrep || templateId ? 'long_lived' : format ?? 'one_evening',
        ...(images === 'on_demand' && { images }),
        // Only set fields are hashed, so requests from before these inputs replay as before.
        ...(difficulty && { difficulty }),
        ...(pacing && { gameMode: pacing }),
        ...(dmPrep && { dmPrep }),
        ...(templateId && { templateId }),
      },
      admit: () => admitPaidCall(principal),
    });
    const formatNote = (dmPrep || templateId) && format === 'one_evening'
      ? ` It is a long-lived adventure: one ${templateId ? 'from a template' : 'with DM Prep'} always is, so format one_evening was ignored.`
      : '';
    const partyNote = template?.party.length && (heroes ?? 'auto') === 'auto'
      ? ` The party is the template's ready party: ${template.party.map(hero => hero.name).join(', ')}.`
      : '';
    return createResult(result, principal, startedAt, `${formatNote}${partyNote}`);
  });

  // Same starts as the website's "Quick Start: Roll the Bones" and "Get Me Rollin'" buttons.
  const startOneTap = async (tool: string, input: OneTapStartInput, requestId: string): Promise<CallToolResult> => {
    const startedAt = Date.now();
    if (!hasScope(principal, 'adventures:create')) {
      audit(principal, tool, startedAt, 'forbidden');
      return toolError(`This connection cannot start new adventures. ${scopeHint(principal, 'Start new adventures')}`);
    }
    const result = await createAdventure({
      ownerKey: `user:${principal.userId}`,
      namespaceId: principal.namespaceId,
      requestId,
      input,
      admit: () => admitPaidCall(principal),
    });
    return createResult(result, principal, startedAt, '', tool);
  };

  server.registerTool('quick_start_adventure', {
    title: 'Quick start a surprise adventure',
    description: 'Start a new text-only adventure with a surprise world and a ready-made party, no questions asked (the website\'s "Quick Start: Roll the Bones"). '
      + 'Use when the player just wants to start playing or to be surprised; use create_adventure when they have an idea. '
      + 'Returns the adventure ID and an operation: call get_operation to wait for the opening, then present it. Spends AI budget.',
    inputSchema: quickStartAdventureInput,
    outputSchema: createAdventureOutput,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async ({ images, requestId }) => startOneTap('quick_start_adventure', { start: 'quick_start', ...(images === 'on_demand' && { images }) }, requestId));

  server.registerTool('start_onboarding_adventure', {
    title: 'Start the guided intro adventure',
    description: 'Start a copy of the guided intro campaign for new players (the website\'s "Get Me Rollin\'"): a ready party and an opening scene already written, so there is no operation to wait for. '
      + 'Use when the player is new and wants the guided introduction. Read it with get_adventure and present the opening scene. '
      + 'The website suggests a few first moves after the opening; do the same: offer two or three things the heroes could try, based on the scene, then ask what they do. '
      + 'Counts toward the realm\'s adventure limit.',
    inputSchema: startOnboardingAdventureInput,
    outputSchema: createAdventureOutput,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async ({ requestId }) => startOneTap('start_onboarding_adventure', { start: 'onboarding' }, requestId));

  server.registerTool('edit_hero', {
    title: 'Edit a hero',
    description: 'Only when the player asks to change a hero, or says yes to keeping an AI hero they just played. Send at least one identity, player or stats field with the hero ID and revision from get_adventure. playedBy family lets the family play an AI hero from now on. Never changes level, XP, HP, traits or items. Refused during a turn. With automatic pictures, a change beyond player, AI role or pronunciation spends one picture call to repaint the portrait.',
    inputSchema: editHeroInput,
    outputSchema: editHeroOutput,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async ({ adventureId, heroId, expectedRevision, ...fields }) => {
    const startedAt = Date.now();
    const refuse = (code: string, message: string) => {
      audit(principal, 'edit_hero', startedAt, code, adventureId);
      return toolError(message, code);
    };
    if (!hasScope(principal, 'adventures:play')) {
      return refuse('forbidden', `This connection cannot edit heroes. ${scopeHint(principal, 'Play turns')}`);
    }
    if (!Object.keys(fields).length) {
      return refuse('invalid_request', 'Provide at least one hero field to edit.');
    }
    const session = await loadOwnedSession(principal, adventureId);
    if (!session) {
      return refuse('not_found', NOT_FOUND_MESSAGE);
    }
    const current = session.party.find(hero => hero.id === heroId);
    if (!current) {
      return refuse('not_found', 'Hero not found. Read get_adventure for the current party.');
    }
    if (fields.aiRole && (fields.playedBy ?? current.playedBy) !== 'ai') {
      return refuse('invalid_request', 'Only an AI hero can have an aiRole.');
    }
    const result = editHero({
      session, heroId, expectedRevision, namespaceId: principal.namespaceId,
      characterData: { ...current, ...fields },
      skipUnchanged: true,
      admitRepaint: () => admitPaidCall(principal, Date.now(), 'assistant_image'),
    });
    if (!result.ok) {
      return refuse(result.body.error, result.body.message);
    }
    audit(principal, 'edit_hero', startedAt, 'ok', adventureId);
    const { hero, revision, repainting } = result;
    const message = repainting ? 'The portrait is being repainted.' : 'No portrait repaint is running for this edit.';
    return {
      content: [{ type: 'text', text: `${hero.name}, revision ${revision}. ${message}` }],
      structuredContent: { hero: toHero(hero, session.adventure?.format), revision, repainting },
    };
  });

  server.registerTool('manage_adventure', {
    title: 'Wrap up, end, or continue an adventure',
    description: 'Change where an adventure is heading, only when the player explicitly asks: wrap_up (finale soon, free), end_here (epilogue now), continue_world (new chapter after a completed adventure), '
      + 'retry_opening (only when get_operation reported the opening failed), set_images, and set_settings (difficulty, pacing, format, narration style, ideas every turn: free, except switching to one evening, which writes a new goal). end_here, continue_world, and retry_opening return an operation to wait for with get_operation and spend AI budget. Nothing is deleted.',
    inputSchema: manageAdventureInput,
    outputSchema: manageAdventureOutput,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async ({ adventureId, action, expectedRevision, requestId, format, images, difficulty, pacing, narrationStyle, ideasEveryTurn }) => {
    const startedAt = Date.now();
    const tool = `manage_adventure:${action}`;
    if (!hasScope(principal, 'adventures:play')) {
      audit(principal, tool, startedAt, 'forbidden');
      return toolError(`This connection cannot change adventures. ${scopeHint(principal, 'Play turns')}`);
    }
    const session = await loadOwnedSession(principal, adventureId);
    if (!session) {
      audit(principal, tool, startedAt, 'not_found');
      return toolError(NOT_FOUND_MESSAGE);
    }
    if (action === 'set_images') {
      if (!images) {
        audit(principal, tool, startedAt, 'missing_images', adventureId);
        return toolError('Say which image setting to use: off, on_demand, or automatic.', 'invalid_request');
      }
      const result = setAdventureImagePolicy(session, images, expectedRevision);
      if (!result.ok) {
        const code = String(result.body.error ?? 'conflict');
        audit(principal, tool, startedAt, code, adventureId);
        return toolError(String(result.body.message ?? 'The image setting cannot change right now.'), code);
      }
      audit(principal, tool, startedAt, 'ok', adventureId);
      return {
        content: [{ type: 'text', text: `Pictures for this adventure are now ${images === 'on_demand' ? 'painted only on request' : images}. This applies to everyone playing it.` }],
        structuredContent: { action, operation: null, replayed: false, revision: result.revision, retryAfterSeconds: null },
      };
    }
    if (action === 'set_settings') {
      const settings = { difficulty, gameMode: pacing, adventureFormat: format, narrationStyle, autoIdeas: ideasEveryTurn };
      if (Object.values(settings).every(value => value === undefined)) {
        audit(principal, tool, startedAt, 'missing_settings', adventureId);
        return toolError('Say which setting to change: difficulty, pacing, format, narrationStyle or ideasEveryTurn.', 'invalid_request');
      }
      // Free, except a switch to one evening that needs a new objective (an AI call).
      const result = changeAdventureSettings({
        session, namespaceId: principal.namespaceId, settings, expectedRevision,
        admitObjective: () => admitPaidCall(principal),
      });
      if (!result.ok) {
        const code = String(result.body.error ?? 'conflict');
        audit(principal, tool, startedAt, code, adventureId);
        return toolError(String(result.body.message ?? 'The settings cannot change right now.'), code);
      }
      audit(principal, tool, startedAt, 'ok', adventureId);
      const changed = [
        difficulty && `difficulty ${difficulty}`,
        pacing && `pacing ${pacing}`,
        format && (format === 'long_lived' ? 'long-lived' : 'one evening'),
        narrationStyle && `${narrationStyle} narration`,
        ideasEveryTurn !== undefined && `ideas every turn ${ideasEveryTurn ? 'on' : 'off'}`,
      ].filter(Boolean).join(', ');
      const xp = result.formatChange?.party ? ' Heroes earned XP for the encounters already won.' : '';
      return {
        content: [{ type: 'text', text: `Settings changed: ${changed} (revision ${result.revision}). This applies to everyone playing it.${xp}` }],
        structuredContent: { action, operation: null, replayed: false, revision: result.revision, retryAfterSeconds: null },
      };
    }
    if (action === 'wrap_up') {
      const result = wrapUpAdventure(session, expectedRevision);
      if (!result.ok) {
        const code = String(result.body.error ?? 'conflict');
        audit(principal, tool, startedAt, code, adventureId);
        return toolError(String(result.body.message ?? 'The adventure cannot wrap up right now.'), code);
      }
      audit(principal, tool, startedAt, result.alreadyRequested ? 'replayed' : 'ok', adventureId);
      return {
        content: [{ type: 'text', text: 'The adventure is heading for its finale. Keep playing: the next turns build to the ending.' }],
        structuredContent: { action, operation: null, replayed: result.alreadyRequested, revision: result.revision, retryAfterSeconds: null },
      };
    }
    // A replayed request id costs nothing. end_here is never refused for budget, like
    // on the website: reaching a limit must not block getting an ending.
    const isReplay = !!operationRepository.getByRequestId(adventureId, requestId);
    const needsAdmission = !isReplay && (action === 'retry_opening' || action === 'continue_world');
    if (needsAdmission) {
      const admission = admitPaidCall(principal);
      if (!admission.ok) {
        audit(principal, tool, startedAt, admission.code, adventureId);
        return toolError(admission.message, admission.code);
      }
    }
    if (action === 'retry_opening') {
      const result = await retryOpening(adventureId, principal.namespaceId, requestId);
      if (!result.ok) {
        audit(principal, tool, startedAt, result.error, adventureId);
        return toolError(result.message, result.error);
      }
      audit(principal, tool, startedAt, result.replayed ? 'replayed' : 'accepted', adventureId);
      const operation = toMcpOperation(result.operation);
      return {
        content: [{ type: 'text', text: `Starting the opening again: operation ${operation?.id ?? 'unknown'}. Call get_operation to wait for it.` }],
        structuredContent: { action, operation, replayed: result.replayed, revision: null, retryAfterSeconds: isPending(operation?.status) ? RETRY_AFTER_SECONDS : null },
      };
    }
    const outcome: AcceptanceOutcome = action === 'end_here'
      ? endAdventureHere({ session, namespaceId: principal.namespaceId, requestId, expectedRevision })
      : continueAdventureWorld({ session, namespaceId: principal.namespaceId, adventureFormat: format ?? 'one_evening', requestId, expectedRevision });
    return lifecycleResult(outcome, action, principal, tool, startedAt, adventureId);
  });
};

const createResult = (result: CreateAdventureResult, principal: McpPrincipal, startedAt: number, note = '', tool = 'create_adventure'): CallToolResult => {
  if (!result.ok) {
    audit(principal, tool, startedAt, result.error);
    return toolError(result.message, result.error);
  }
  const operation = toMcpOperation(result.operation);
  audit(principal, tool, startedAt, result.replayed ? 'replayed' : 'accepted', result.sessionId);
  const failed = operation?.status === 'failed';
  return {
    content: [{
      type: 'text',
      text: failed
        ? `Adventure ${result.sessionId} exists but its opening did not finish. Call manage_adventure with action retry_opening (new requestId) if the player wants to try again.`
        : !operation
          ? `Adventure ${result.sessionId} is ready with its opening scene. Read it with get_adventure and present it.`
          : `Adventure ${result.sessionId} is being prepared (operation ${operation.id}). Call get_operation to wait for the opening scene, then present it. Opening scenes can take a minute.${note}`,
    }],
    structuredContent: {
      adventureId: result.sessionId,
      operation,
      replayed: result.replayed,
      retryAfterSeconds: isPending(operation?.status) ? RETRY_AFTER_SECONDS : null,
    },
  };
};

const lifecycleResult = (outcome: AcceptanceOutcome, action: string, principal: McpPrincipal, tool: string, startedAt: number, sessionId: string): CallToolResult => {
  if (outcome.status >= 400) {
    const code = String(outcome.body.error ?? 'conflict');
    audit(principal, tool, startedAt, code, sessionId);
    return toolError(String(outcome.body.message ?? 'This cannot be done right now.'), code);
  }
  const accepted = outcome.body as unknown as OperationAcceptedResponse;
  const operation = toMcpOperation(accepted.operation);
  audit(principal, tool, startedAt, accepted.replayed ? 'replayed' : 'accepted', sessionId);
  return {
    content: [{ type: 'text', text: `${action === 'end_here' ? 'Ending the adventure' : 'Starting a new chapter'}: operation ${operation?.id}. Call get_operation to wait for the story.` }],
    structuredContent: {
      action,
      operation,
      replayed: !!accepted.replayed,
      revision: null,
      retryAfterSeconds: isPending(operation?.status) ? RETRY_AFTER_SECONDS : null,
    },
  };
};
